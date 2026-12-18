// Типы ответов API — сгенерированы из OpenAPI бэкенда (npm run gen:api → schema.d.ts).
import type { components } from "./schema";

type S = components["schemas"];

export type Me = S["MeOut"];
export type TokenOut = S["TokenOut"];
export type Category = S["CategoryOut"];
export type CategoryBrief = S["CategoryBrief"];
export type ContractorBrief = S["ContractorBrief"];
export type Photo = S["PhotoOut"];

export type PublicMapItem = S["PublicMapItem"];
export type PublicMapOut = S["PublicMapOut"];
export type NearbyItem = S["NearbyItem"];
export type NearbyOut = S["NearbyOut"];
export type PublicStatus = S["PublicStatusOut"];
export type Vehicles = S["VehiclesOut"];
export type Vehicle = S["VehicleOut"];
export type GeoResult = S["GeoResultOut"];
export type GeoSearch = S["GeoSearchOut"];

export type Created = S["CreatedOut"];
export type MyRequests = S["MyRequestsOut"];
export type MyRequestItem = S["MyRequestItem"];
export type MyRequestDetail = S["MyRequestDetail"];

export type ArmList = S["ArmListOut"];
export type ArmListItem = S["ArmListItem"];
export type ArmDetail = S["ArmDetail"];
export type ArmEvent = S["EventOut"];
export type ArmMap = S["ArmMapOut"];
export type ArmMapItem = S["ArmMapItem"];

export type ExecutorList = S["ExecutorListOut"];
export type ExecutorItem = S["ExecutorItem"];

export type Notification = S["NotificationOut"];
export type Notifications = S["NotificationsOut"];

export type Contractor = S["ContractorOut"];
export type Contractors = S["ContractorsOut"];
export type Street = S["StreetOut"];
export type Streets = S["StreetsOut"];
export type StreetAssignment = S["StreetAssignmentOut"];
export type StreetAssignments = S["StreetAssignmentsOut"];

export type AdminUser = S["AdminUserOut"];
export type AdminUsers = S["AdminUsersOut"];
export type Settings = S["SettingsOut"];
export type Report = S["ReportOut"];
export type ApiError = S["ErrorOut"];
