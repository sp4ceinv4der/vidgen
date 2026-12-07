// Delivery tags are heard by Grok voices only; they are never shown or spoken by others.
const TAG = /\[(?:pause|long-pause|sigh|breath)\]|<\/?(?:emphasis|slow|soft)>/g;

export const stripTags = (text: string) => text.replace(TAG, " ").replace(/\s+/g, " ").trim();
