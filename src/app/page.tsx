"use client";

import {
  DndContext,
  DragEndEvent,
  useDraggable,
  useDroppable,
} from "@dnd-kit/core";
import { format } from "date-fns";
import { CSSProperties, useEffect, useMemo, useState } from "react";
import { assignCustomers, findNextAvailableStart, getCheckedInRotation, hasConflict, isQualified } from "@/lib/assignment";
import { INITIAL_STAFF, SERVICES } from "@/lib/data";
import { CLOSE_MINUTES, OPEN_MINUTES, SNAP_MINUTES, clampToSchedule, formatMinutes, fromTimeInputValue, snapMinutes, toTimeInputValue } from "@/lib/time";
import { Booking, CustomerBookingInput, Service, Staff } from "@/lib/types";

const STORAGE_KEY = "salon-scheduler-v1";
const PX_PER_MINUTE = 2;

const categoryCardClasses: Record<Service["category"], string> = {
  "Hand Treatment": "bg-blue-100 border-blue-200",
  "Foot Treatment": "bg-violet-100 border-violet-200",
  "Nail Enhancement": "bg-amber-100 border-amber-200",
  Waxing: "bg-pink-100 border-pink-200",
  Spa: "bg-green-100 border-green-200",
  "Combo Promotion": "bg-indigo-100 border-indigo-200",
  Others: "bg-zinc-100 border-zinc-200",
};

function classNames(...tokens: Array<string | false | null | undefined>) {
  return tokens.filter(Boolean).join(" ");
}

type DraftCustomer = {
  customerName: string;
  serviceIds: string[];
  favoriteStaffId?: number;
};

const BOARD_HEADER_HEIGHT = 48;

function capitalizeFirstLetter(value: string) {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function BookingCard({
  booking,
  service,
  conflicted,
  top,
  height,
  onResizeStart,
  onOpen,
  onToggleFavorite,
}: {
  booking: Booking;
  service: Service;
  conflicted: boolean;
  top: number;
  height: number;
  onResizeStart: (bookingId: string, clientY: number) => void;
  onOpen: (bookingId: string) => void;
  onToggleFavorite: (bookingId: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: booking.id,
    data: {
      type: "booking",
      bookingId: booking.id,
      staffId: booking.staffId,
      startMin: booking.startMin,
    },
  });

  const dragStyle: CSSProperties = {
    transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
    top,
    height,
    zIndex: isDragging ? 30 : 10,
  };
  const showServiceLine = height >= 40;
  const showTimeLine = height >= 58;

  const cardThemeClass = booking.favoriteStaffId
    ? categoryCardClasses[service.category]
    : "bg-zinc-100 border-zinc-200";

  return (
    <div
      data-booking-card="true"
      ref={setNodeRef}
      style={dragStyle}
      className={classNames(
        "absolute left-2 right-2 overflow-hidden rounded-xl border p-2 text-left shadow-xs",
        cardThemeClass,
        conflicted && "border-red-500",
      )}
      onClick={(event) => {
        event.stopPropagation();
        onOpen(booking.id);
      }}
    >
      <div className="mb-1 flex items-start justify-between gap-2">
        <div {...listeners} {...attributes} className="min-w-0 cursor-grab active:cursor-grabbing">
          <div className="truncate text-sm font-semibold">👤 {booking.customerName} · ${service.price} {booking.favoriteStaffId && "💖"}</div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onToggleFavorite(booking.id);
            }}
            className={classNames(
              "rounded px-1 py-0.5 text-xs",
              booking.favoriteStaffId ? "text-rose-600 hover:bg-rose-50" : "text-zinc-500 hover:bg-zinc-100",
            )}
            aria-label="Toggle favorite staff lock"
            title="Toggle favorite staff lock"
          >
            ♥
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onOpen(booking.id);
            }}
            className="rounded px-1 py-0.5 text-xs text-zinc-600 hover:bg-white/70"
            aria-label="Open booking details"
          >
            ⋯
          </button>
        </div>
      </div>
      <div {...listeners} {...attributes} className="cursor-grab active:cursor-grabbing">
        {showServiceLine && <div className="truncate text-xs">💅 {service.name}</div>}
        {showTimeLine && <div className="truncate text-xs">⏰ {formatMinutes(booking.startMin)} - {formatMinutes(booking.endMin)}</div>}
      </div>
      <div
        className="mt-1 h-2 w-full cursor-ns-resize rounded bg-white/70"
        onPointerDown={(event) => {
          event.stopPropagation();
          onResizeStart(booking.id, event.clientY);
        }}
      />
    </div>
  );
}

function StaffDroppable({ staffId, children }: { staffId: number; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: `staff-${staffId}` });
  return (
    <div ref={setNodeRef} className={classNames("relative min-w-50 border-l border-zinc-200", isOver && "bg-zinc-50")}>{children}</div>
  );
}

export default function Home() {
  const [isMounted, setIsMounted] = useState(false);
  const [staff, setStaff] = useState<Staff[]>(INITIAL_STAFF);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [openMinutes, setOpenMinutes] = useState(OPEN_MINUTES);
  const [closeMinutes, setCloseMinutes] = useState(CLOSE_MINUTES);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showRotationModal, setShowRotationModal] = useState(false);
  const [showDailyBookingsModal, setShowDailyBookingsModal] = useState(false);
  const [settingsOpenTime, setSettingsOpenTime] = useState(toTimeInputValue(OPEN_MINUTES));
  const [settingsCloseTime, setSettingsCloseTime] = useState(toTimeInputValue(CLOSE_MINUTES));
  const [showCheckInModal, setShowCheckInModal] = useState(false);
  const [showBookingModal, setShowBookingModal] = useState(false);
  const [selectedCheckInIds, setSelectedCheckInIds] = useState<number[]>([]);
  const [draftCustomers, setDraftCustomers] = useState<DraftCustomer[]>([{ customerName: "", serviceIds: [SERVICES[0].id], favoriteStaffId: undefined }]);
  const [serviceSearch, setServiceSearch] = useState("");
  const [autoAssignTime, setAutoAssignTime] = useState(true);
  const [preferredTime, setPreferredTime] = useState<string>(toTimeInputValue(OPEN_MINUTES));
  const [preferredEndTime, setPreferredEndTime] = useState<string>(toTimeInputValue(OPEN_MINUTES + 60));
  const [alerts, setAlerts] = useState<string[]>([]);
  const [nowMinutes, setNowMinutes] = useState(new Date().getHours() * 60 + new Date().getMinutes());
  const [editingBookingId, setEditingBookingId] = useState<string | null>(null);
  const [quickAdd, setQuickAdd] = useState<{ staffId: number; minute: number; topPx: number; leftPx: number } | null>(null);
  const [resizeState, setResizeState] = useState<{ bookingId: string; startY: number; originalEnd: number } | null>(null);

  const servicesById = useMemo(() => new Map(SERVICES.map((service) => [service.id, service])), []);
  const groupedServices = useMemo(() => {
    const keyword = serviceSearch.trim().toLowerCase();
    const filtered = SERVICES.filter((service) => {
      if (!keyword) return true;
      return (
        service.name.toLowerCase().includes(keyword)
        || service.id.toLowerCase().includes(keyword)
        || service.category.toLowerCase().includes(keyword)
      );
    });

    const group = new Map<Service["category"], Service[]>();
    for (const service of filtered) {
      const bucket = group.get(service.category) ?? [];
      bucket.push(service);
      group.set(service.category, bucket);
    }
    return group;
  }, [serviceSearch]);
  const allGroupedServices = useMemo(() => {
    const group = new Map<Service["category"], Service[]>();
    for (const service of SERVICES) {
      const bucket = group.get(service.category) ?? [];
      bucket.push(service);
      group.set(service.category, bucket);
    }
    return group;
  }, []);
  const filteredServiceIds = useMemo(
    () => new Set([...groupedServices.values()].flat().map((service) => service.id)),
    [groupedServices],
  );

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setIsMounted(true);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!isMounted) return;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as {
        staff?: Staff[];
        bookings?: Booking[];
        openMinutes?: number;
        closeMinutes?: number;
      };
      const frame = window.requestAnimationFrame(() => {
        if (parsed.staff?.length) {
          setStaff(parsed.staff);
        }
        if (Array.isArray(parsed.bookings)) {
          setBookings(parsed.bookings);
        }
        if (typeof parsed.openMinutes === "number") {
          setOpenMinutes(parsed.openMinutes);
        }
        if (typeof parsed.closeMinutes === "number") {
          setCloseMinutes(parsed.closeMinutes);
        }
      });
      return () => window.cancelAnimationFrame(frame);
    } catch {
      const frame = window.requestAnimationFrame(() => {
        setAlerts(["Saved data could not be loaded. Starting with defaults."]);
      });
      return () => window.cancelAnimationFrame(frame);
    }
  }, [isMounted]);

  useEffect(() => {
    if (!isMounted) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ staff, bookings, openMinutes, closeMinutes }));
  }, [isMounted, staff, bookings, openMinutes, closeMinutes]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      const now = new Date();
      setNowMinutes(now.getHours() * 60 + now.getMinutes());
    }, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!resizeState) return;

    const onPointerMove = (event: PointerEvent) => {
      setBookings((previous) => {
        const target = previous.find((booking) => booking.id === resizeState.bookingId);
        if (!target) return previous;

        const deltaMinutes = snapMinutes((event.clientY - resizeState.startY) / PX_PER_MINUTE);
        const minEnd = target.startMin + SNAP_MINUTES;
        const proposedEnd = Math.max(minEnd, Math.min(closeMinutes, resizeState.originalEnd + deltaMinutes));

        if (hasConflict(previous, target.staffId, target.startMin, proposedEnd, target.id)) {
          return previous;
        }

        return previous.map((booking) =>
          booking.id === target.id
            ? {
              ...booking,
              endMin: proposedEnd,
            }
            : booking,
        );
      });
    };

    const onPointerUp = () => setResizeState(null);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);

    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [closeMinutes, resizeState]);

  const checkedInStaff = useMemo(() => getCheckedInRotation(staff), [staff]);
  const absentStaff = useMemo(() => staff.filter((member) => !member.checkedIn), [staff]);

  const conflictedBookingIds = useMemo(() => {
    const conflicted = new Set<string>();
    const byStaff = new Map<number, Booking[]>();
    for (const booking of bookings) {
      const list = byStaff.get(booking.staffId) ?? [];
      list.push(booking);
      byStaff.set(booking.staffId, list);
    }

    for (const list of byStaff.values()) {
      const sorted = [...list].sort((a, b) => a.startMin - b.startMin);
      for (let index = 1; index < sorted.length; index += 1) {
        if (sorted[index].startMin < sorted[index - 1].endMin) {
          conflicted.add(sorted[index].id);
          conflicted.add(sorted[index - 1].id);
        }
      }
    }
    return conflicted;
  }, [bookings]);

  const summary = useMemo(() => {
    const totalBookings = bookings.length;
    const totalServices = bookings.length;
    const totalRevenue = bookings.reduce((sum, booking) => {
      const service = servicesById.get(booking.serviceId);
      return sum + (service?.price ?? 0);
    }, 0);
    const currentBookings = bookings.filter((booking) => nowMinutes >= booking.startMin && nowMinutes < booking.endMin);
    const pastBookings = bookings.filter((booking) => booking.endMin <= nowMinutes);
    const comingBookings = bookings.filter((booking) => booking.startMin > nowMinutes);
    return {
      totalBookings,
      totalServices,
      totalRevenue,
      currentBookings,
      pastBookings,
      comingBookings,
    };
  }, [bookings, nowMinutes, servicesById]);

  const calendarHeight = (closeMinutes - openMinutes) * PX_PER_MINUTE;
  const showNowLine = nowMinutes >= openMinutes && nowMinutes <= closeMinutes;
  const pastAreaHeight = Math.max(0, Math.min(calendarHeight, (nowMinutes - openMinutes) * PX_PER_MINUTE));

  const openCheckInModal = () => {
    const checkedInIds = getCheckedInRotation(staff).map((member) => member.id);
    setSelectedCheckInIds(checkedInIds);
    setShowCheckInModal(true);
  };

  const openSettingsModal = () => {
    setSettingsOpenTime(toTimeInputValue(openMinutes));
    setSettingsCloseTime(toTimeInputValue(closeMinutes));
    setShowSettingsModal(true);
  };

  const applyWorkingHours = () => {
    const nextOpen = fromTimeInputValue(settingsOpenTime);
    const nextClose = fromTimeInputValue(settingsCloseTime);
    if (nextClose - nextOpen < 60) {
      setAlerts(["Working hour range must be at least 1 hour."]);
      return;
    }

    setOpenMinutes(nextOpen);
    setCloseMinutes(nextClose);
    setPreferredTime((previous) => toTimeInputValue(Math.max(nextOpen, Math.min(fromTimeInputValue(previous), nextClose - SNAP_MINUTES))));

    setBookings((previous) => {
      const adjusted = previous
        .map((booking) => {
          const duration = booking.endMin - booking.startMin;
          const nextStart = clampToSchedule(booking.startMin, duration, nextOpen, nextClose);
          const nextEnd = nextStart + duration;
          if (nextEnd > nextClose) {
            return null;
          }
          return {
            ...booking,
            startMin: nextStart,
            endMin: nextEnd,
          };
        })
        .filter((booking): booking is Booking => booking !== null);
      return adjusted;
    });

    setShowSettingsModal(false);
  };

  const applyCheckIn = () => {
    setStaff((previous) =>
      previous.map((member) => {
        const index = selectedCheckInIds.indexOf(member.id);
        if (index === -1) {
          return { ...member, checkedIn: false, rotationOrder: null };
        }
        return {
          ...member,
          checkedIn: true,
          rotationOrder: index + 1,
        };
      }),
    );
    setShowCheckInModal(false);
  };

  const toggleCheckInSelection = (staffId: number) => {
    setSelectedCheckInIds((previous) => {
      if (previous.includes(staffId)) {
        return previous.filter((id) => id !== staffId);
      }
      return [...previous, staffId];
    });
  };

  const resetDraftBooking = () => {
    setDraftCustomers([{ customerName: "", serviceIds: [SERVICES[0].id], favoriteStaffId: undefined }]);
    setServiceSearch("");
    setAutoAssignTime(true);
    setPreferredTime(toTimeInputValue(openMinutes));
    setPreferredEndTime(toTimeInputValue(Math.min(closeMinutes, openMinutes + 60)));
  };

  const addDraftCustomer = () => {
    setDraftCustomers((previous) => [...previous, { customerName: "", serviceIds: [SERVICES[0].id], favoriteStaffId: undefined }]);
  };

  const submitBooking = () => {
    if (checkedInStaff.length === 0) {
      setAlerts(["No staff checked in. Check in staff before creating bookings."]);
      return;
    }

    const normalized = draftCustomers.flatMap<CustomerBookingInput>((item) => {
      const customerName = capitalizeFirstLetter(item.customerName.trim());
      if (!customerName) {
        return [];
      }

      return item.serviceIds
        .filter(Boolean)
        .map((serviceId) => ({
          customerName,
          serviceId,
          favoriteStaffId: item.favoriteStaffId,
        }));
    });

    if (normalized.length === 0) {
      setAlerts(["Add at least one customer name before saving."]);
      return;
    }

    const manualStart = fromTimeInputValue(preferredTime);
    const manualEnd = fromTimeInputValue(preferredEndTime);
    const manualDuration = !autoAssignTime && manualEnd > manualStart
      ? manualEnd - manualStart
      : undefined;

    const result = assignCustomers({
      customers: normalized,
      staff,
      services: SERVICES,
      existingBookings: bookings,
      preferredStartMin: autoAssignTime ? undefined : manualStart,
      openMinutes,
      closeMinutes,
    });

    setStaff(result.updatedStaff);

    const adjustedBookings: Booking[] = [];
    const extraWarnings: string[] = [];

    for (const booking of result.createdBookings) {
      if (!manualDuration) {
        adjustedBookings.push(booking);
        continue;
      }

      const adjustedEnd = Math.max(
        booking.startMin + SNAP_MINUTES,
        Math.min(closeMinutes, booking.startMin + manualDuration),
      );

      if (hasConflict([...bookings, ...adjustedBookings], booking.staffId, booking.startMin, adjustedEnd, booking.id)) {
        extraWarnings.push(`${booking.customerName} (${booking.serviceId}): Could not apply custom end time due to conflict.`);
        adjustedBookings.push(booking);
        continue;
      }

      adjustedBookings.push({
        ...booking,
        endMin: adjustedEnd,
      });
    }

    setBookings((previous) => [...previous, ...adjustedBookings]);

    const warningMessages = result.warnings.map(
      (warning) => `${warning.customerName} (${warning.serviceId}): ${warning.message}`,
    );
    const allWarnings = [...warningMessages, ...extraWarnings];

    setAlerts(
      allWarnings.length
        ? allWarnings
        : [`Added ${adjustedBookings.length} booking${adjustedBookings.length > 1 ? "s" : ""}.`],
    );
    resetDraftBooking();
    setShowBookingModal(false);
  };

  const onDragEnd = (event: DragEndEvent) => {
    const active = event.active;
    const over = event.over;
    if (!over || active.data.current?.type !== "booking") {
      return;
    }

    const bookingId = String(active.data.current.bookingId);
    const startMin = Number(active.data.current.startMin);
    const sourceStaffId = Number(active.data.current.staffId);

    const overId = String(over.id);
    const targetStaffId = overId.startsWith("staff-") ? Number(overId.replace("staff-", "")) : sourceStaffId;

    const minuteDelta = snapMinutes(event.delta.y / PX_PER_MINUTE);
    setBookings((previous) => {
      const booking = previous.find((item) => item.id === bookingId);
      if (!booking) return previous;

      if (booking.favoriteStaffId && targetStaffId !== booking.favoriteStaffId) {
        setAlerts(["This booking is locked to favorite staff. Remove favorite to reassign."]);
        return previous;
      }

      const duration = booking.endMin - booking.startMin;
      const nextStart = clampToSchedule(startMin + minuteDelta, duration, openMinutes, closeMinutes);
      const nextEnd = nextStart + duration;

      const targetMember = staff.find((member) => member.id === targetStaffId);
      const service = servicesById.get(booking.serviceId);
      if (!targetMember || !service || !isQualified(targetMember, service)) {
        setAlerts(["Target staff cannot perform this service. Booking moved back."]);
        return previous;
      }

      if (hasConflict(previous, targetStaffId, nextStart, nextEnd, booking.id)) {
        setAlerts(["Time conflict detected. Booking moved back."]);
        return previous;
      }

      return previous.map((item) =>
        item.id === booking.id
          ? {
            ...item,
            staffId: targetStaffId,
            startMin: nextStart,
            endMin: nextEnd,
          }
          : item,
      );
    });
  };

  const editingBooking = editingBookingId
    ? bookings.find((booking) => booking.id === editingBookingId) ?? null
    : null;

  const hourlyLabels = useMemo(() => {
    const labels: number[] = [];
    for (let minute = openMinutes; minute <= closeMinutes; minute += 60) {
      labels.push(minute);
    }
    return labels;
  }, [closeMinutes, openMinutes]);

  const openQuickAdd = () => {
    if (!quickAdd) {
      setShowBookingModal(true);
      return;
    }
    setAutoAssignTime(false);
    setPreferredTime(toTimeInputValue(quickAdd.minute));
    setPreferredEndTime(toTimeInputValue(Math.min(closeMinutes, quickAdd.minute + 60)));
    setShowBookingModal(true);
    setQuickAdd(null);
  };

  if (!isMounted) {
    return (
      <div className="min-h-screen bg-zinc-100 p-5 text-zinc-900">
        <div className="mx-auto max-w-375 rounded-2xl bg-zinc-50 p-4 shadow-sm">
          <div className="text-sm text-zinc-500">Loading scheduler...</div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-100 p-5 text-zinc-900">
      <div className="mx-auto max-w-375 rounded-2xl bg-zinc-50 p-4 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm text-zinc-500">Nail Salon Staff Assignment</div>
            <h1 className="text-2xl font-semibold">{format(new Date(), "EEEE, d MMMM yyyy")}</h1>
            <div className="text-xs text-zinc-500">Working hours: {formatMinutes(openMinutes)} - {formatMinutes(closeMinutes)}</div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm" onClick={openCheckInModal} type="button">
              Staff Check-in
            </button>
            <button className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm" onClick={() => setShowBookingModal(true)} type="button">
              + New Appointment
            </button>
            <button className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm" onClick={openSettingsModal} type="button">
              Settings
            </button>
          </div>
        </div>

        <div className="mb-3 grid gap-2 md:grid-cols-3">
          <button
            type="button"
            onClick={() => setShowDailyBookingsModal(true)}
            className="rounded-xl border border-zinc-200 bg-white p-3 text-left text-sm hover:bg-zinc-50"
          >
            <div className="text-zinc-500">Daily Bookings</div>
            <div className="text-xl font-semibold">{summary.totalBookings}</div>
            <div className="text-xs text-zinc-500">Services: {summary.totalServices} · Revenue: ${summary.totalRevenue}</div>
          </button>
          <div className="rounded-xl border border-zinc-200 bg-white p-3 text-sm">
            <div className="text-zinc-500">Estimated Revenue</div>
            <div className="text-xl font-semibold">${summary.totalRevenue}</div>
          </div>
          <div className="rounded-xl border border-zinc-200 bg-white p-3 text-sm">
            <div className="text-zinc-500">Next In Rotation</div>
            <div className="mt-1 flex flex-wrap gap-1">
              {checkedInStaff.slice(0, 4).map((member) => (
                <span key={member.id} className="rounded-full bg-zinc-100 px-2 py-1 text-xs">
                  #{member.rotationOrder} {member.name}
                </span>
              ))}
              {checkedInStaff.length === 0 && <span className="text-sm font-semibold">N/A</span>}
            </div>
            {checkedInStaff.length > 0 && (
              <button className="mt-2 rounded border border-zinc-300 px-2 py-1 text-xs" onClick={() => setShowRotationModal(true)} type="button">
                More
              </button>
            )}
          </div>
        </div>

        <div className="mb-3 flex flex-wrap gap-2">
          {checkedInStaff.map((member) => (
            <span key={member.id} className="rounded-full border border-zinc-200 bg-white px-3 py-1 text-xs">
              #{member.rotationOrder} {member.name} · Working
            </span>
          ))}
          {absentStaff.slice(0, 6).map((member) => (
            <span key={member.id} className="rounded-full border border-zinc-200 bg-zinc-100 px-3 py-1 text-xs text-zinc-500">
              {member.name} · Not Present
            </span>
          ))}
        </div>

        {alerts.length > 0 && (
          <div className="mb-3 rounded-xl border border-zinc-200 bg-white p-3 text-sm">
            {alerts.map((message) => (
              <div key={message}>• {message}</div>
            ))}
          </div>
        )}

        <div className="overflow-auto rounded-xl border border-zinc-200 bg-white">
          <DndContext
            onDragEnd={onDragEnd}
          >
            <div className="relative flex min-w-225">
              {showNowLine && (
                <>
                  <div
                    className="pointer-events-none absolute right-0 left-24 z-10 bg-[#eee]"
                    style={{
                      top: BOARD_HEADER_HEIGHT,
                      height: pastAreaHeight,
                    }}
                  />
                  <div
                    className="pointer-events-none absolute right-0 left-24 z-20 border-t-2 border-red-500"
                    style={{ top: BOARD_HEADER_HEIGHT + (nowMinutes - openMinutes) * PX_PER_MINUTE }}
                  />
                </>
              )}

              <div className="sticky left-0 z-20 w-24 border-r border-zinc-200 bg-white">
                <div className="h-12 border-b border-zinc-200 px-2 py-3 text-xs font-semibold text-zinc-500">Time</div>
                <div className="relative" style={{ height: calendarHeight }}>
                  {hourlyLabels.map((minute) => (
                    <div
                      key={minute}
                      className="absolute left-0 right-0 -translate-y-1/2 px-2 text-xs text-zinc-500"
                      style={{ top: (minute - openMinutes) * PX_PER_MINUTE }}
                    >
                      {formatMinutes(minute)}
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid flex-1" style={{ gridTemplateColumns: `repeat(${Math.max(checkedInStaff.length, 1)}, minmax(200px, 1fr))` }}>
                {checkedInStaff.length === 0 && (
                  <div className="p-8 text-sm text-zinc-500">No staff checked in. Open Staff Check-in to begin assignments.</div>
                )}

                {checkedInStaff.map((member) => (
                  <StaffDroppable key={member.id} staffId={member.id}>
                    <div className="sticky top-0 z-10 h-12 border-b border-zinc-200 bg-zinc-50 px-3 py-2 text-sm font-semibold">
                      {member.name}
                      <span className="ml-2 rounded-full bg-zinc-200 px-2 py-0.5 text-xs">#{member.rotationOrder}</span>
                    </div>

                    <div
                      className="relative"
                      onClick={(event) => {
                        const target = event.target as HTMLElement;
                        if (target.closest("[data-booking-card='true']")) {
                          return;
                        }
                        const rect = event.currentTarget.getBoundingClientRect();
                        const localX = event.clientX - rect.left;
                        const localY = event.clientY - rect.top;
                        const snappedMinute = clampToSchedule(
                          openMinutes + snapMinutes(localY / PX_PER_MINUTE),
                          15,
                          openMinutes,
                          closeMinutes,
                        );
                        setQuickAdd({
                          staffId: member.id,
                          minute: snappedMinute,
                          topPx: Math.max(16, Math.min(localY, calendarHeight - 16)),
                          leftPx: Math.max(18, Math.min(localX, rect.width - 18)),
                        });
                      }}
                      style={{
                        height: calendarHeight,
                        backgroundImage:
                          "repeating-linear-gradient(to bottom, transparent 0, transparent 17px, rgba(228,228,231,1) 18px)",
                        backgroundSize: `100% ${SNAP_MINUTES * PX_PER_MINUTE}px`,
                      }}
                    >
                      {quickAdd?.staffId === member.id && (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            openQuickAdd();
                          }}
                          className="absolute z-30 -translate-x-1/2 -translate-y-1/2 rounded-full border border-zinc-300 bg-white px-2 py-1 text-xs font-medium shadow-sm"
                          style={{ top: quickAdd.topPx, left: quickAdd.leftPx }}
                        >
                          + Add
                        </button>
                      )}

                      {bookings
                        .filter((booking) => booking.staffId === member.id)
                        .map((booking) => {
                          const service = servicesById.get(booking.serviceId);
                          if (!service) return null;
                          return (
                            <BookingCard
                              key={booking.id}
                              booking={booking}
                              service={service}
                              conflicted={conflictedBookingIds.has(booking.id)}
                              top={(booking.startMin - openMinutes) * PX_PER_MINUTE}
                              height={(booking.endMin - booking.startMin) * PX_PER_MINUTE}
                              onResizeStart={(bookingId, clientY) => {
                                const existing = bookings.find((item) => item.id === bookingId);
                                if (!existing) return;
                                setResizeState({ bookingId, startY: clientY, originalEnd: existing.endMin });
                              }}
                              onToggleFavorite={(bookingId) => {
                                setBookings((previous) =>
                                  previous.map((item) =>
                                    item.id === bookingId
                                      ? {
                                        ...item,
                                        favoriteStaffId: item.favoriteStaffId ? undefined : item.staffId,
                                      }
                                      : item,
                                  ),
                                );
                              }}
                              onOpen={setEditingBookingId}
                            />
                          );
                        })}
                    </div>
                  </StaffDroppable>
                ))}
              </div>
            </div>
          </DndContext>
        </div>
      </div>

      {showSettingsModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold">Timeline Working Hours</h2>
              <button onClick={() => setShowSettingsModal(false)} type="button">✕</button>
            </div>

            <div className="space-y-3 text-sm">
              <label className="block">
                <span className="mb-1 block text-zinc-500">Start time</span>
                <input
                  type="time"
                  step={SNAP_MINUTES * 60}
                  value={settingsOpenTime}
                  className="w-full rounded border border-zinc-300 px-2 py-1"
                  onChange={(event) => setSettingsOpenTime(event.target.value)}
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-zinc-500">End time</span>
                <input
                  type="time"
                  step={SNAP_MINUTES * 60}
                  value={settingsCloseTime}
                  className="w-full rounded border border-zinc-300 px-2 py-1"
                  onChange={(event) => setSettingsCloseTime(event.target.value)}
                />
              </label>

              <button className="w-full rounded-lg bg-zinc-900 px-3 py-2 text-sm text-white" onClick={applyWorkingHours} type="button">
                Save Working Hours
              </button>
            </div>
          </div>
        </div>
      )}

      {showDailyBookingsModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-3xl rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold">Daily Booking List</h2>
              <button onClick={() => setShowDailyBookingsModal(false)} type="button">✕</button>
            </div>

            <div className="mb-3 grid gap-2 md:grid-cols-3 text-sm">
              <div className="rounded border border-zinc-200 bg-zinc-50 p-2">
                <div className="text-zinc-500">Current</div>
                <div className="font-semibold">{summary.currentBookings.length}</div>
              </div>
              <div className="rounded border border-zinc-200 bg-zinc-50 p-2">
                <div className="text-zinc-500">Coming</div>
                <div className="font-semibold">{summary.comingBookings.length}</div>
              </div>
              <div className="rounded border border-zinc-200 bg-zinc-50 p-2">
                <div className="text-zinc-500">Past</div>
                <div className="font-semibold">{summary.pastBookings.length}</div>
              </div>
            </div>

            <div className="max-h-[60vh] space-y-4 overflow-auto text-sm">
              {([
                ["Current", summary.currentBookings],
                ["Coming", summary.comingBookings],
                ["Past", summary.pastBookings],
              ] as const).map(([label, list]) => (
                <section key={label}>
                  <h3 className="mb-2 font-semibold">{label}</h3>
                  {list.length === 0 ? (
                    <div className="rounded border border-zinc-200 p-2 text-zinc-500">No {label.toLowerCase()} bookings.</div>
                  ) : (
                    <div className="space-y-2">
                      {list
                        .slice()
                        .sort((a, b) => a.startMin - b.startMin)
                        .map((booking) => {
                          const service = servicesById.get(booking.serviceId);
                          const staffMember = staff.find((member) => member.id === booking.staffId);
                          return (
                            <div key={booking.id} className="rounded border border-zinc-200 p-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="font-medium">{booking.customerName} {booking.favoriteStaffId ? "💖" : ""}</div>
                                <div className="text-zinc-500">{formatMinutes(booking.startMin)} - {formatMinutes(booking.endMin)}</div>
                              </div>
                              <div className="text-zinc-600">Service: {service?.name ?? booking.serviceId} · Staff: {staffMember?.name ?? "Unknown"}</div>
                              <div className="text-zinc-600">Revenue: ${service?.price ?? 0}</div>
                              {(label === "Coming" || label === "Current") && (
                                <div className="mt-2 flex gap-2">
                                  <button
                                    type="button"
                                    className="rounded border border-zinc-300 px-2 py-1 text-xs"
                                    onClick={() => {
                                      setEditingBookingId(booking.id);
                                      setShowDailyBookingsModal(false);
                                    }}
                                  >
                                    Modify
                                  </button>
                                  <button
                                    type="button"
                                    className="rounded border border-red-300 px-2 py-1 text-xs text-red-600"
                                    onClick={() => {
                                      const confirmed = window.confirm("Delete this booking?");
                                      if (!confirmed) return;
                                      setBookings((previous) => previous.filter((item) => item.id !== booking.id));
                                    }}
                                  >
                                    Delete
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  )}
                </section>
              ))}
            </div>
          </div>
        </div>
      )}

      {showCheckInModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-xl rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold">Staff Check-in</h2>
              <button onClick={() => setShowCheckInModal(false)} type="button">✕</button>
            </div>
            <div className="max-h-[50vh] space-y-2 overflow-auto">
              {staff.map((member) => {
                const selectedIndex = selectedCheckInIds.indexOf(member.id);
                return (
                  <label key={member.id} className="flex items-center justify-between rounded-lg border border-zinc-200 p-2">
                    <span>{member.name}</span>
                    <div className="flex items-center gap-2">
                      {selectedIndex >= 0 && <span className="rounded-full bg-zinc-200 px-2 py-0.5 text-xs">#{selectedIndex + 1}</span>}
                      <input
                        type="checkbox"
                        checked={selectedIndex >= 0}
                        onChange={() => toggleCheckInSelection(member.id)}
                      />
                    </div>
                  </label>
                );
              })}
            </div>
            <button className="mt-4 w-full rounded-lg bg-zinc-900 px-3 py-2 text-sm text-white" onClick={applyCheckIn} type="button">
              Check In Selected Staff
            </button>
          </div>
        </div>
      )}

      {showBookingModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold">Add Booking</h2>
              <button
                onClick={() => {
                  setShowBookingModal(false);
                  setQuickAdd(null);
                  resetDraftBooking();
                }}
                type="button"
              >
                ✕
              </button>
            </div>

            <div className="mb-4 flex flex-wrap items-center gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={autoAssignTime} onChange={(event) => setAutoAssignTime(event.target.checked)} />
                Auto-assign next available
              </label>
              {!autoAssignTime && (
                <>
                  <label className="flex items-center gap-2">
                    Preferred start time
                    <input
                      type="time"
                      value={preferredTime}
                      step={SNAP_MINUTES * 60}
                      className="rounded border border-zinc-300 px-2 py-1"
                      onChange={(event) => setPreferredTime(event.target.value)}
                    />
                  </label>
                  <label className="flex items-center gap-2">
                    Preferred end time
                    <input
                      type="time"
                      value={preferredEndTime}
                      step={SNAP_MINUTES * 60}
                      className="rounded border border-zinc-300 px-2 py-1"
                      onChange={(event) => setPreferredEndTime(event.target.value)}
                    />
                  </label>
                </>
              )}
            </div>

            <div className="mb-3">
              <input
                type="text"
                value={serviceSearch}
                onChange={(event) => setServiceSearch(event.target.value)}
                placeholder="Search service by name, ID, or category"
                className="w-full rounded border border-zinc-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="max-h-[45vh] space-y-3 overflow-auto">
              {draftCustomers.map((customer, index) => (
                <div key={`customer-${index}`} className="space-y-2 rounded-lg border border-zinc-200 p-3">
                  <input
                    className="rounded border border-zinc-300 px-3 py-2 text-sm"
                    placeholder="Customer name"
                    value={customer.customerName}
                    onChange={(event) => {
                      const nextName = capitalizeFirstLetter(event.target.value);
                      setDraftCustomers((previous) =>
                        previous.map((item, itemIndex) =>
                          itemIndex === index
                            ? {
                              ...item,
                              customerName: nextName,
                            }
                            : item,
                        ),
                      );
                    }}
                  />

                  <label className="block text-xs text-zinc-500">
                    Favorite staff (optional)
                    <select
                      className="mt-1 w-full rounded border border-zinc-300 px-2 py-1 text-sm"
                      value={customer.favoriteStaffId ?? ""}
                      onChange={(event) => {
                        const nextFav = event.target.value ? Number(event.target.value) : undefined;
                        setDraftCustomers((previous) =>
                          previous.map((item, itemIndex) =>
                            itemIndex === index
                              ? {
                                ...item,
                                favoriteStaffId: nextFav,
                              }
                              : item,
                          ),
                        );
                      }}
                    >
                      <option value="">No favorite (reassignable)</option>
                      {checkedInStaff.map((member) => (
                        <option key={member.id} value={member.id}>
                          {member.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="space-y-2">
                    {customer.serviceIds.map((serviceId, serviceIndex) => (
                      <div key={`service-${serviceIndex}`} className="flex gap-2">
                        <select
                          className="flex-1 rounded border border-zinc-300 px-3 py-2 text-sm"
                          value={serviceId}
                          onChange={(event) => {
                            setDraftCustomers((previous) =>
                              previous.map((item, itemIndex) => {
                                if (itemIndex !== index) {
                                  return item;
                                }
                                return {
                                  ...item,
                                  serviceIds: item.serviceIds.map((currentId, currentIndex) =>
                                    currentIndex === serviceIndex ? event.target.value : currentId,
                                  ),
                                };
                              }),
                            );
                          }}
                        >
                          {groupedServices.size === 0 && (
                            <option value={serviceId}>No matching services</option>
                          )}
                          {!filteredServiceIds.has(serviceId) && (
                            <optgroup label="Selected">
                              <option value={serviceId}>{servicesById.get(serviceId)?.name ?? serviceId}</option>
                            </optgroup>
                          )}
                          {[...groupedServices.entries()].map(([category, items]) => (
                            <optgroup key={category} label={category}>
                              {items.map((service) => (
                                <option key={service.id} value={service.id}>
                                  {service.name} (${service.price})
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                        <button
                          className="rounded border border-zinc-300 px-2 py-1 text-sm"
                          type="button"
                          onClick={() => {
                            setDraftCustomers((previous) =>
                              previous.map((item, itemIndex) => {
                                if (itemIndex !== index) {
                                  return item;
                                }
                                if (item.serviceIds.length === 1) {
                                  return item;
                                }
                                return {
                                  ...item,
                                  serviceIds: item.serviceIds.filter((_, currentIndex) => currentIndex !== serviceIndex),
                                };
                              }),
                            );
                          }}
                        >
                          Remove Service
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      className="rounded border border-zinc-300 px-2 py-1 text-sm"
                      type="button"
                      onClick={() => {
                        setDraftCustomers((previous) =>
                          previous.map((item, itemIndex) =>
                            itemIndex === index
                              ? {
                                ...item,
                                serviceIds: [...item.serviceIds, SERVICES[0].id],
                              }
                              : item,
                          ),
                        );
                      }}
                    >
                      + Add Service
                    </button>
                    <button
                      className="rounded border border-zinc-300 px-2 py-1 text-sm"
                      type="button"
                      onClick={() =>
                        setDraftCustomers((previous) =>
                          previous.length === 1 ? previous : previous.filter((_, itemIndex) => itemIndex !== index),
                        )
                      }
                    >
                      Remove Customer
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <button className="rounded-lg border border-zinc-300 px-3 py-2 text-sm" onClick={addDraftCustomer} type="button">
                Add Another Customer
              </button>
              <button className="rounded-lg bg-zinc-900 px-3 py-2 text-sm text-white" onClick={submitBooking} type="button">
                Create Booking
              </button>
            </div>
          </div>
        </div>
      )}

      {editingBooking && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold">Edit Booking</h2>
              <button onClick={() => setEditingBookingId(null)} type="button">✕</button>
            </div>

            <div className="space-y-3 text-sm">
              <label className="block">
                <span className="mb-1 block text-zinc-500">Customer</span>
                <input
                  type="text"
                  value={editingBooking.customerName}
                  className="w-full rounded border border-zinc-300 px-2 py-1"
                  onChange={(event) => {
                    const nextName = capitalizeFirstLetter(event.target.value);
                    setBookings((previous) =>
                      previous.map((item) =>
                        item.id === editingBooking.id
                          ? {
                            ...item,
                            customerName: nextName,
                          }
                          : item,
                      ),
                    );
                  }}
                />
              </label>

              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={Boolean(editingBooking.favoriteStaffId)}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setBookings((previous) =>
                      previous.map((item) =>
                        item.id === editingBooking.id
                          ? {
                            ...item,
                            favoriteStaffId: checked ? item.staffId : undefined,
                          }
                          : item,
                      ),
                    );
                  }}
                />
                Favorite staff lock (💖)
              </label>

              <label className="block">
                <span className="mb-1 block text-zinc-500">Service</span>
                <select
                  value={editingBooking.serviceId}
                  className="w-full rounded border border-zinc-300 px-2 py-1"
                  onChange={(event) => {
                    const nextServiceId = event.target.value;
                    setBookings((previous) => {
                      const current = previous.find((item) => item.id === editingBooking.id);
                      if (!current) return previous;
                      const nextService = servicesById.get(nextServiceId);
                      const currentStaff = staff.find((member) => member.id === current.staffId);
                      if (!nextService || !currentStaff || !isQualified(currentStaff, nextService)) {
                        setAlerts(["Current staff cannot perform selected service."]);
                        return previous;
                      }

                      let nextStart = clampToSchedule(current.startMin, nextService.duration, openMinutes, closeMinutes);
                      let nextEnd = nextStart + nextService.duration;
                      if (hasConflict(previous, current.staffId, nextStart, nextEnd, current.id)) {
                        const available = findNextAvailableStart(
                          previous,
                          current.staffId,
                          nextService.duration,
                          nextStart,
                          current.id,
                          openMinutes,
                          closeMinutes,
                        );
                        if (available === null) {
                          setAlerts(["No available slot for selected service on this staff."]);
                          return previous;
                        }
                        nextStart = available;
                        nextEnd = available + nextService.duration;
                      }

                      return previous.map((item) =>
                        item.id === current.id
                          ? {
                            ...item,
                            serviceId: nextServiceId,
                            startMin: nextStart,
                            endMin: nextEnd,
                          }
                          : item,
                      );
                    });
                  }}
                >
                  {[...allGroupedServices.entries()].map(([category, items]) => (
                    <optgroup key={category} label={category}>
                      {items.map((service) => (
                        <option key={service.id} value={service.id}>
                          {service.name} (${service.price})
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-zinc-500">Start Time</span>
                <input
                  type="time"
                  step={SNAP_MINUTES * 60}
                  value={toTimeInputValue(editingBooking.startMin)}
                  className="w-full rounded border border-zinc-300 px-2 py-1"
                  onChange={(event) => {
                    const targetStart = snapMinutes(fromTimeInputValue(event.target.value));
                    setBookings((previous) => {
                      const current = previous.find((item) => item.id === editingBooking.id);
                      if (!current) return previous;
                      const duration = current.endMin - current.startMin;
                      const start = clampToSchedule(targetStart, duration, openMinutes, closeMinutes);
                      const end = start + duration;
                      if (hasConflict(previous, current.staffId, start, end, current.id)) {
                        setAlerts(["Time conflict detected. Pick another time."]);
                        return previous;
                      }
                      return previous.map((item) =>
                        item.id === current.id
                          ? {
                            ...item,
                            startMin: start,
                            endMin: end,
                          }
                          : item,
                      );
                    });
                  }}
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-zinc-500">End Time</span>
                <input
                  type="time"
                  step={SNAP_MINUTES * 60}
                  value={toTimeInputValue(editingBooking.endMin)}
                  className="w-full rounded border border-zinc-300 px-2 py-1"
                  onChange={(event) => {
                    const targetEnd = snapMinutes(fromTimeInputValue(event.target.value));
                    setBookings((previous) => {
                      const current = previous.find((item) => item.id === editingBooking.id);
                      if (!current) return previous;
                      const end = Math.max(current.startMin + SNAP_MINUTES, Math.min(targetEnd, closeMinutes));
                      if (hasConflict(previous, current.staffId, current.startMin, end, current.id)) {
                        setAlerts(["Time conflict detected. Pick another end time."]);
                        return previous;
                      }
                      return previous.map((item) =>
                        item.id === current.id
                          ? {
                            ...item,
                            endMin: end,
                          }
                          : item,
                      );
                    });
                  }}
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-zinc-500">Staff</span>
                <select
                  value={editingBooking.staffId}
                  disabled={Boolean(editingBooking.favoriteStaffId)}
                  className="w-full rounded border border-zinc-300 px-2 py-1"
                  onChange={(event) => {
                    const nextStaffId = Number(event.target.value);
                    setBookings((previous) => {
                      const current = previous.find((item) => item.id === editingBooking.id);
                      if (!current) return previous;
                      const service = servicesById.get(current.serviceId);
                      const nextStaff = staff.find((member) => member.id === nextStaffId);
                      if (!service || !nextStaff || !isQualified(nextStaff, service)) {
                        setAlerts(["Selected staff cannot perform this service."]);
                        return previous;
                      }
                      if (hasConflict(previous, nextStaffId, current.startMin, current.endMin, current.id)) {
                        const nextStart = findNextAvailableStart(
                          previous,
                          nextStaffId,
                          current.endMin - current.startMin,
                          current.startMin,
                          current.id,
                          openMinutes,
                          closeMinutes,
                        );
                        if (nextStart === null) {
                          setAlerts(["No available slot found for selected staff."]);
                          return previous;
                        }
                        return previous.map((item) =>
                          item.id === current.id
                            ? {
                              ...item,
                              staffId: nextStaffId,
                              startMin: nextStart,
                              endMin: nextStart + (current.endMin - current.startMin),
                            }
                            : item,
                        );
                      }
                      return previous.map((item) =>
                        item.id === current.id
                          ? {
                            ...item,
                            staffId: nextStaffId,
                          }
                          : item,
                      );
                    });
                  }}
                >
                  {checkedInStaff.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block text-zinc-500">Note</span>
                <input
                  type="text"
                  value={editingBooking.note ?? ""}
                  className="w-full rounded border border-zinc-300 px-2 py-1"
                  onChange={(event) => {
                    const nextNote = event.target.value;
                    setBookings((previous) =>
                      previous.map((item) =>
                        item.id === editingBooking.id
                          ? {
                            ...item,
                            note: nextNote,
                          }
                          : item,
                      ),
                    );
                  }}
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-zinc-500">Description</span>
                <textarea
                  value={editingBooking.description ?? ""}
                  className="min-h-20 w-full rounded border border-zinc-300 px-2 py-1"
                  onChange={(event) => {
                    const nextDescription = event.target.value;
                    setBookings((previous) =>
                      previous.map((item) =>
                        item.id === editingBooking.id
                          ? {
                            ...item,
                            description: nextDescription,
                          }
                          : item,
                      ),
                    );
                  }}
                />
              </label>

              <div className="flex gap-2 pt-2">
                <button
                  className="rounded-lg border border-zinc-300 px-3 py-2"
                  onClick={() => setEditingBookingId(null)}
                  type="button"
                >
                  Done
                </button>
                <button
                  className="rounded-lg bg-red-600 px-3 py-2 text-white"
                  onClick={() => {
                    setBookings((previous) => previous.filter((booking) => booking.id !== editingBooking.id));
                    setEditingBookingId(null);
                  }}
                  type="button"
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showRotationModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold">Full Rotation List</h2>
              <button onClick={() => setShowRotationModal(false)} type="button">✕</button>
            </div>
            <div className="max-h-[55vh] space-y-2 overflow-auto">
              {checkedInStaff.map((member) => (
                <div key={member.id} className="flex items-center justify-between rounded border border-zinc-200 px-3 py-2 text-sm">
                  <span>{member.name}</span>
                  <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs">#{member.rotationOrder}</span>
                </div>
              ))}
              {checkedInStaff.length === 0 && <div className="text-sm text-zinc-500">No checked-in staff.</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
