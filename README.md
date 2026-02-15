# Nail Salon Staff Assignment System (MVP)

Next.js + TypeScript scheduling system for nail salon reception workflow.

## Run

```bash
npm install
npm run dev
```

Open http://localhost:3000

## Implemented MVP

- Daily calendar view (10:00 AM to 8:00 PM) with one column per checked-in staff.
- Staff check-in modal with sequence-based rotation order.
- Group booking modal with multi-customer add flow.
- Automatic assignment rules:
	- Waxing + price < $25 → last waxing-qualified staff in rotation, keep position.
	- Non-waxing + price < $25 → last qualified staff in rotation, keep position.
	- Price >= $25 → next qualified staff in rotation, then move to end.
- Availability-aware placement with next available slot detection.
- Drag-and-drop booking movement between staff and time.
- Booking resize handle for duration updates.
- Conflict prevention and warning messages.
- Edit/delete booking modal.
- Current-time red indicator line.
- LocalStorage persistence for staff state, rotation, and bookings.

## Data Sources

- Staff seed data: `src/lib/data.ts`
- Services seed data: `src/lib/data.ts`

## Core Modules

- Assignment engine: `src/lib/assignment.ts`
- Time helpers: `src/lib/time.ts`
- Domain types: `src/lib/types.ts`
- UI page: `src/app/page.tsx`

## Notes

- This version is frontend-only (no backend).
- Data persists per browser using localStorage key: `salon-scheduler-v1`.
