"""Read one group of Chromium PIDs per line and emit total Windows private bytes."""
import ctypes as c
import sys
from ctypes import wintypes as w


class Counters(c.Structure):
    _fields_ = [
        ("cb", w.DWORD),
        ("page_faults", w.DWORD),
        ("working_sets_and_quotas", c.c_size_t * 6),
        ("pagefile", c.c_size_t),
        ("peak_pagefile", c.c_size_t),
        ("private_usage", c.c_size_t),
    ]


PROCESS_QUERY_INFORMATION = 0x0400
PROCESS_VM_READ = 0x0010
kernel = c.WinDLL("kernel32")
kernel.OpenProcess.argtypes = (w.DWORD, w.BOOL, w.DWORD)
kernel.OpenProcess.restype = w.HANDLE
kernel.CloseHandle.argtypes = (w.HANDLE,)
read_memory = c.WinDLL("psapi").GetProcessMemoryInfo
read_memory.argtypes = (w.HANDLE, c.POINTER(Counters), w.DWORD)
read_memory.restype = w.BOOL


def private_bytes(pid):
    handle = kernel.OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, False, pid)
    if not handle:
        return None
    try:
        counts = Counters()
        counts.cb = c.sizeof(counts)
        if read_memory(handle, c.byref(counts), counts.cb):
            return counts.private_usage
    finally:
        kernel.CloseHandle(handle)


for line in sys.stdin:
    values = [private_bytes(int(pid)) for pid in line.strip().split(",")]
    # Discard incomplete samples, e.g. when a renderer exited after listing PIDs.
    print(sum(values) if all(values) else 0, flush=True)
