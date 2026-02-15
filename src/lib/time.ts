export const OPEN_MINUTES = 10 * 60;
export const CLOSE_MINUTES = 20 * 60;
export const SNAP_MINUTES = 15;

export function clampToSchedule(
    minutes: number,
    duration: number,
    openMinutes = OPEN_MINUTES,
    closeMinutes = CLOSE_MINUTES,
) {
    const latestStart = closeMinutes - duration;
    return Math.max(openMinutes, Math.min(minutes, latestStart));
}

export function snapMinutes(minutes: number) {
    return Math.round(minutes / SNAP_MINUTES) * SNAP_MINUTES;
}

export function formatMinutes(minutes: number) {
    const total = ((minutes % (24 * 60)) + 24 * 60) % (24 * 60);
    const hour24 = Math.floor(total / 60);
    const minute = total % 60;
    const period = hour24 >= 12 ? "PM" : "AM";
    const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
    return `${String(hour12).padStart(2, "0")}:${String(minute).padStart(2, "0")} ${period}`;
}

export function toTimeInputValue(minutes: number) {
    const hour24 = Math.floor(minutes / 60);
    const minute = minutes % 60;
    return `${String(hour24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function fromTimeInputValue(value: string) {
    const [hour, minute] = value.split(":").map(Number);
    if (Number.isNaN(hour) || Number.isNaN(minute)) {
        return OPEN_MINUTES;
    }
    return hour * 60 + minute;
}
