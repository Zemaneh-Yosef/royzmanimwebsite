// @ts-check
/**
 * How many days of forecast to download, counting the day itself: through this week's Saturday, and from Wednesday on
 * through next week's, so that whole weeks (Sunday to Saturday) can be seen.
 * @param {number} dayOfWeek 0 = Sunday ... 6 = Saturday
 */
export function forecastDays(dayOfWeek) {
	const throughSaturday = 6 - dayOfWeek + 1;
	return dayOfWeek >= 3 ? throughSaturday + 7 : throughSaturday;
}
