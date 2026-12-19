/** An id from a URL, or null if it cannot be one. */
export const incidentId = (text: string) => (/^\d{1,9}$/.test(text) ? Number(text) : null);
