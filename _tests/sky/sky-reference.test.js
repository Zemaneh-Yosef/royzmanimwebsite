// @ts-check
/**
 * The sky model against libRadtran 2.0.6 (Emde et al. 2016): MYSTIC's Monte Carlo in a spherical atmosphere (US
 * standard air, 300 DU ozone, its default Shettle haze scaled to the optical depth with Angstrom 1.3, single-scattering
 * albedo 0.9, Henyey-Greenstein g 0.76, ground albedo 0.15), 400-700 nm every 20 nm, made into luminance and
 * chromaticity with the same CIE tables. Monte Carlo noise under 2%. The same 40 points as the app's SkyReferenceTest.
 *
 * Daylight and the sunrise: luminance within 30%, colour within 0.03 (xy). Twilight to the Sun 6 degrees down:
 * within 1.6 times and 0.045; 9 degrees down (Monte Carlo noise 2-8% there): within 2 times and 0.06. Past that the
 * reference's own noise grows to 10-25% and it is not held to it (12 degrees down it is mostly within 0.6-1.3 times,
 * the glow low toward the Sun at 0.4).
 *
 *   deno test _tests/sky/
 */
import { PhysicalSky } from "../../assets/js/astro/sky/physical-sky.js";
import { SkyAir } from "../../assets/js/astro/sky/sky-air.js";

/** [sza, aod, view altitude, view azimuth from the Sun, Y (cd/m^2), x, y] */
const REFS = [
	[60, 0.03, 90, 0, 1198, 0.239, 0.243], [60, 0.03, 30, 0, 1.572e4, 0.296, 0.312], [60, 0.03, 30, 180, 2132, 0.238, 0.244],
	[60, 0.03, 5, 0, 1.517e4, 0.302, 0.324], [60, 0.03, 5, 180, 8306, 0.271, 0.295],
	[60, 0.15, 90, 0, 1745, 0.256, 0.264], [60, 0.15, 30, 0, 5.526e4, 0.314, 0.332], [60, 0.15, 30, 180, 2458, 0.246, 0.255],
	[60, 0.15, 5, 0, 3.214e4, 0.332, 0.348], [60, 0.15, 5, 180, 6201, 0.285, 0.306],
	[90, 0.03, 90, 0, 134.6, 0.264, 0.278], [90, 0.03, 30, 0, 587.5, 0.301, 0.315], [90, 0.03, 30, 180, 346.9, 0.278, 0.297],
	[90, 0.03, 5, 0, 5837, 0.433, 0.411], [90, 0.03, 5, 180, 557.5, 0.366, 0.366],
	[90, 0.15, 90, 0, 127.8, 0.259, 0.273], [90, 0.15, 30, 0, 631.9, 0.310, 0.322], [90, 0.15, 30, 180, 288.9, 0.270, 0.291],
	[90, 0.15, 5, 0, 3084, 0.457, 0.406], [90, 0.15, 5, 180, 262.2, 0.320, 0.330],
	[94, 0.03, 90, 0, 5.097, 0.242, 0.247], [94, 0.03, 30, 0, 25.97, 0.272, 0.283], [94, 0.03, 30, 180, 8.489, 0.251, 0.261],
	[94, 0.03, 5, 0, 363.1, 0.400, 0.395], [94, 0.03, 5, 180, 7.272, 0.257, 0.275],
	[94, 0.15, 90, 0, 5.156, 0.240, 0.248], [94, 0.15, 30, 0, 28.78, 0.283, 0.297], [94, 0.15, 30, 180, 7.811, 0.247, 0.263],
	[94, 0.15, 5, 0, 185.1, 0.429, 0.399], [94, 0.15, 5, 180, 5.85, 0.259, 0.276],
	[96, 0.03, 90, 0, 0.4878, 0.225, 0.229], [96, 0.03, 30, 0, 3.045, 0.259, 0.272], [96, 0.03, 30, 180, 0.6664, 0.235, 0.241],
	[96, 0.03, 5, 0, 55.52, 0.393, 0.386], [96, 0.03, 5, 180, 1.114, 0.268, 0.281],
	[96, 0.15, 90, 0, 0.5265, 0.237, 0.242], [96, 0.15, 30, 0, 3.729, 0.272, 0.290], [96, 0.15, 30, 180, 0.7027, 0.238, 0.251],
	[96, 0.15, 5, 0, 27.28, 0.425, 0.394], [96, 0.15, 5, 180, 0.7815, 0.264, 0.280],
	[99, 0.03, 90, 0, 0.01865, 0.237, 0.235], [99, 0.03, 30, 0, 0.1177, 0.258, 0.301], [99, 0.03, 30, 180, 0.04169, 0.229, 0.236],
	[99, 0.03, 5, 0, 4.355, 0.379, 0.388], [99, 0.03, 5, 180, 0.07863, 0.280, 0.304],
	[99, 0.15, 90, 0, 0.02485, 0.231, 0.239], [99, 0.15, 30, 0, 0.1598, 0.275, 0.286], [99, 0.15, 30, 180, 0.04822, 0.246, 0.246],
	[99, 0.15, 5, 0, 2.124, 0.422, 0.395], [99, 0.15, 5, 180, 0.05076, 0.281, 0.294]
];

Deno.test("matches libRadtran", () => {
	const bad = [];
	for (const [sza, aod, alt, fromSun, Y, cx, cy] of REFS) {
		const sky = new PhysicalSky({ sunAltDeg: 90 - sza, sunAzDeg: 90, air: new SkyAir({ aod, temperatureC: 15 }), year: 2026 });
		const c = sky.sunlitXyz(alt, 90 + fromSun);
		const s = c[0] + c[1] + c[2];
		const ratio = c[1] / Y;
		const dxy = Math.hypot(c[0] / s - cx, c[1] / s - cy);
		const [lo, hi, maxDxy] = sza <= 90 ? [0.7, 1.3, 0.03] : sza <= 96 ? [1 / 1.6, 1.6, 0.045] : [0.5, 2, 0.06];
		const okY = ratio >= lo && ratio <= hi;
		const okC = dxy <= maxDxy;
		if (!okY || !okC) bad.push(`sza ${sza} aod ${aod} view ${alt}/${fromSun}: ratio ${ratio.toFixed(2)} dxy ${dxy.toFixed(3)}`);
	}
	if (bad.length) throw new Error(bad.join("; "));
});
