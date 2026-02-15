export type ServiceCategory =
    | "Hand Treatment"
    | "Foot Treatment"
    | "Nail Enhancement"
    | "Waxing"
    | "Spa"
    | "Combo Promotion"
    | "Others";

export type Service = {
    id: string;
    name: string;
    category: ServiceCategory;
    price: number;
    duration: number;
    requiresEnhancement: boolean;
    requiresWaxing?: boolean;
};

export type Staff = {
    id: number;
    name: string;
    services: string[];
    canDoEnhancements: boolean;
    canDoWaxing: boolean;
    checkedIn: boolean;
    rotationOrder: number | null;
};

export type Booking = {
    id: string;
    customerName: string;
    serviceId: string;
    note?: string;
    description?: string;
    favoriteStaffId?: number;
    staffId: number;
    startMin: number;
    endMin: number;
    createdAt: string;
};

export type CustomerBookingInput = {
    customerName: string;
    serviceId: string;
    favoriteStaffId?: number;
};

export type AssignmentWarning = {
    customerName: string;
    serviceId: string;
    message: string;
};
