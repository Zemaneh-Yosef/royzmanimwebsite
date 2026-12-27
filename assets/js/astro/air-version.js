/**
 * How the air is put together. Change it when that changes: forecasts stored before are then left alone, and so are the
 * answers of a server still putting it together the old way (server-air.js). 2: blended between the model's cells;
 * 3: sunset corrected by the share of land among them, ground heights from our own terrain, lakes at their own height;
 * 4: the visible sunset's from its own vantage point, as the visible sunrise's
 * 5: sensor pressure, event altitude for the weather directions and geometric pressure-level heights
 */
export const AIR_VERSION = 5;
