import { Booking, CustomerBookingInput, Service, Staff, AssignmentWarning } from "@/lib/types";
import { CLOSE_MINUTES, OPEN_MINUTES, SNAP_MINUTES, clampToSchedule, snapMinutes } from "@/lib/time";

const LOW_PRICE_THRESHOLD = 25;

export function getCheckedInRotation(staff: Staff[]) {
    return staff
        .filter((member) => member.checkedIn)
        .sort((a, b) => (a.rotationOrder ?? Number.MAX_SAFE_INTEGER) - (b.rotationOrder ?? Number.MAX_SAFE_INTEGER));
}

export function isQualified(staff: Staff, service: Service) {
    if (!staff.services.includes(service.id)) {
        return false;
    }
    if (service.requiresEnhancement && !staff.canDoEnhancements) {
        return false;
    }
    if (service.requiresWaxing && !staff.canDoWaxing) {
        return false;
    }
    return true;
}

export function hasConflict(
    bookings: Booking[],
    staffId: number,
    startMin: number,
    endMin: number,
    excludeBookingId?: string,
) {
    return bookings.some((booking) => {
        if (booking.staffId !== staffId || booking.id === excludeBookingId) {
            return false;
        }
        return startMin < booking.endMin && endMin > booking.startMin;
    });
}

export function findNextAvailableStart(
    bookings: Booking[],
    staffId: number,
    duration: number,
    requestedStartMin: number,
    excludeBookingId?: string,
    openMinutes = OPEN_MINUTES,
    closeMinutes = CLOSE_MINUTES,
) {
    let cursor = clampToSchedule(snapMinutes(requestedStartMin), duration, openMinutes, closeMinutes);
    while (cursor + duration <= closeMinutes) {
        const end = cursor + duration;
        if (!hasConflict(bookings, staffId, cursor, end, excludeBookingId)) {
            return cursor;
        }
        cursor += SNAP_MINUTES;
    }
    return null;
}

function idAtEnd(rotationIds: number[], validSet: Set<number>) {
    for (let index = rotationIds.length - 1; index >= 0; index -= 1) {
        if (validSet.has(rotationIds[index])) {
            return rotationIds[index];
        }
    }
    return null;
}

function firstInRotation(rotationIds: number[], validSet: Set<number>) {
    for (const id of rotationIds) {
        if (validSet.has(id)) {
            return id;
        }
    }
    return null;
}

function rotateToEnd(rotationIds: number[], assignedId: number) {
    const filtered = rotationIds.filter((id) => id !== assignedId);
    filtered.push(assignedId);
    return filtered;
}

export function assignCustomers(params: {
    customers: CustomerBookingInput[];
    staff: Staff[];
    services: Service[];
    existingBookings: Booking[];
    preferredStartMin?: number;
    openMinutes?: number;
    closeMinutes?: number;
}) {
    const {
        customers,
        staff,
        services,
        existingBookings,
        preferredStartMin,
        openMinutes = OPEN_MINUTES,
        closeMinutes = CLOSE_MINUTES,
    } = params;

    const servicesById = new Map(services.map((service) => [service.id, service]));
    const checkedIn = getCheckedInRotation(staff);
    let rotationIds = checkedIn.map((member) => member.id);

    const createdBookings: Booking[] = [];
    const warnings: AssignmentWarning[] = [];

    for (const customer of customers) {
        const service = servicesById.get(customer.serviceId);
        if (!service) {
            warnings.push({
                customerName: customer.customerName,
                serviceId: customer.serviceId,
                message: "Service not found.",
            });
            continue;
        }

        const qualified = checkedIn.filter((member) => isQualified(member, service));
        if (qualified.length === 0) {
            warnings.push({
                customerName: customer.customerName,
                serviceId: customer.serviceId,
                message: "No qualified checked-in staff. Manual assignment required.",
            });
            continue;
        }

        const qualifiedIds = new Set(qualified.map((member) => member.id));

        let selectedStaffId: number | null = null;
        let keepRotationPosition = false;

        if (customer.favoriteStaffId) {
            const favorite = checkedIn.find((member) => member.id === customer.favoriteStaffId);
            if (!favorite || !isQualified(favorite, service)) {
                warnings.push({
                    customerName: customer.customerName,
                    serviceId: customer.serviceId,
                    message: "Favorite staff is not available or not qualified for this service.",
                });
                continue;
            }

            const favoriteStart = findNextAvailableStart(
                [...existingBookings, ...createdBookings],
                favorite.id,
                service.duration,
                preferredStartMin ?? openMinutes,
                undefined,
                openMinutes,
                closeMinutes,
            );

            if (favoriteStart === null) {
                warnings.push({
                    customerName: customer.customerName,
                    serviceId: customer.serviceId,
                    message: "Favorite staff has no available slot in the selected time range.",
                });
                continue;
            }

            createdBookings.push({
                id: crypto.randomUUID(),
                customerName: customer.customerName,
                serviceId: customer.serviceId,
                note: "",
                description: "",
                favoriteStaffId: favorite.id,
                staffId: favorite.id,
                startMin: favoriteStart,
                endMin: favoriteStart + service.duration,
                createdAt: new Date().toISOString(),
            });

            continue;
        }

        if (service.requiresWaxing && service.price < LOW_PRICE_THRESHOLD) {
            const waxingIds = new Set(qualified.filter((member) => member.canDoWaxing).map((member) => member.id));
            selectedStaffId = idAtEnd(rotationIds, waxingIds);
            keepRotationPosition = true;
        } else if (!service.requiresWaxing && service.price < LOW_PRICE_THRESHOLD) {
            selectedStaffId = idAtEnd(rotationIds, qualifiedIds);
            keepRotationPosition = true;
        } else {
            selectedStaffId = firstInRotation(rotationIds, qualifiedIds);
            keepRotationPosition = false;
        }

        if (!selectedStaffId) {
            warnings.push({
                customerName: customer.customerName,
                serviceId: customer.serviceId,
                message: "Could not determine staff by rotation rules.",
            });
            continue;
        }

        const baseline = preferredStartMin ?? openMinutes;
        const nextStart = findNextAvailableStart(
            [...existingBookings, ...createdBookings],
            selectedStaffId,
            service.duration,
            baseline,
            undefined,
            openMinutes,
            closeMinutes,
        );

        if (nextStart === null) {
            warnings.push({
                customerName: customer.customerName,
                serviceId: customer.serviceId,
                message: "All qualified staff are fully booked for this service window.",
            });
            continue;
        }

        createdBookings.push({
            id: crypto.randomUUID(),
            customerName: customer.customerName,
            serviceId: customer.serviceId,
            note: "",
            description: "",
            favoriteStaffId: undefined,
            staffId: selectedStaffId,
            startMin: nextStart,
            endMin: nextStart + service.duration,
            createdAt: new Date().toISOString(),
        });

        if (!keepRotationPosition) {
            rotationIds = rotateToEnd(rotationIds, selectedStaffId);
        }
    }

    const updatedStaff = staff.map((member) => {
        if (!member.checkedIn) {
            return { ...member, rotationOrder: null };
        }
        return {
            ...member,
            rotationOrder: rotationIds.indexOf(member.id) + 1,
        };
    });

    return {
        createdBookings,
        warnings,
        updatedStaff,
    };
}
