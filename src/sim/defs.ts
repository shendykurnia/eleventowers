// Every balance number lives here, so tuning never means touching the rules.
// All values are a first pass and need playtesting.

import type { RentLevel, UnitDef, UnitKind } from './types';

export const DEFS: Record<UnitKind, UnitDef> = {
  lobby: {
    kind: 'lobby',
    name: 'Lobby',
    role: 'fixed',
    width: 5,
    cost: 0,
    income: 0,
    upkeep: 0,
    open: [],
    likes: 'Where everyone comes in.',
  },
  elevator: {
    kind: 'elevator',
    name: 'Elevator',
    role: 'service',
    width: 1,
    cost: 10_000,
    income: 0,
    upkeep: 500,
    open: [],
    likes: 'Floors 4 and up need it. Everyone likes being close.',
    noise: { level: 6, day: true, evening: true, label: 'elevator hum' },
  },
  apartment: {
    kind: 'apartment',
    name: 'Apartment',
    role: 'home',
    width: 2,
    cost: 20_000,
    income: 4_000,
    upkeep: 0,
    open: [],
    likes: 'Quiet evenings, a view, food close by.',
  },
  office: {
    kind: 'office',
    name: 'Office',
    role: 'work',
    width: 3,
    cost: 36_000,
    income: 6_000,
    upkeep: 0,
    open: [],
    likes: 'Low floors by the elevator. Empty at night.',
  },
  cafe: {
    kind: 'cafe',
    name: 'Café',
    role: 'business',
    width: 2,
    cost: 30_000,
    income: 5_000,
    upkeep: 0,
    open: [{ from: 7, to: 18 }],
    likes: 'Offices within 3 floors, a spot by the elevator.',
    noise: { level: 10, day: true, evening: false, label: 'café' },
  },
  restaurant: {
    kind: 'restaurant',
    name: 'Restaurant',
    role: 'business',
    width: 4,
    cost: 90_000,
    income: 12_000,
    upkeep: 0,
    open: [
      { from: 12, to: 14 },
      { from: 18, to: 23 },
    ],
    likes: 'High floors with a view, homes within 3 floors.',
    noise: { level: 20, day: false, evening: true, label: 'restaurant' },
  },
  gym: {
    kind: 'gym',
    name: 'Gym',
    role: 'business',
    width: 4,
    cost: 70_000,
    income: 8_000,
    upkeep: 0,
    open: [{ from: 6, to: 22 }],
    likes: 'Homes and offices within 3 floors. Loud.',
    noise: { level: 28, day: true, evening: true, label: 'gym' },
  },
  garden: {
    kind: 'garden',
    name: 'Sky garden',
    role: 'amenity',
    width: 4,
    cost: 24_000,
    income: 0,
    upkeep: 3_000,
    open: [],
    likes: 'Blocks noise passing through. Homes love one nearby.',
  },
  stairs: {
    kind: 'stairs',
    name: 'Stairs',
    role: 'service',
    width: 1,
    cost: 6_000,
    income: 0,
    upkeep: 0,
    open: [],
    likes: 'Fits a spare cell. Rooms within 2 cells like the shortcut.',
  },
};

/** The order units appear in the build tray. */
export const BUILD_ORDER: UnitKind[] = ['apartment', 'office', 'cafe', 'elevator', 'restaurant', 'garden', 'gym', 'stairs'];

export const RENT: Record<RentLevel, { income: number; mood: number; label: string }> = {
  low: { income: 0.8, mood: 8, label: 'Low' },
  normal: { income: 1, mood: 0, label: 'Normal' },
  high: { income: 1.25, mood: -10, label: 'High' },
};

export const TUNING = {
  startCash: 70_000,
  /** The first morning starts at 08:00. */
  startMinute: 8 * 60,
  /** Game minutes per real second at 1x. A day takes 3 minutes. */
  minutesPerSecond: 8,

  /** Share of the build cost a tenant pays once, when first moving in. */
  depositShare: 0.25,
  demolishRefund: 0.5,
  moveCostShare: 0.2,
  /** The first few move-ins happen within the hour, so the opening never stalls. */
  guaranteedMoveIns: 3,
  /** Hourly chance an empty home or office fills, by how the spot would feel. */
  fillChance: [
    { min: 60, chance: 0.6 },
    { min: 40, chance: 0.3 },
    { min: 0, chance: 0.05 },
  ],
  /** Share of the gap to the target mood closed each game hour. */
  moodDrift: 0.34,
  /** Income scales with mood / 50, kept inside these limits. */
  incomeMin: 0.5,
  incomeMax: 1.3,

  /** At midnight, a tenant below this mood gives notice. */
  noticeBelow: 35,
  noticeDays: 3,
  happyAt: 60,

  // Noise
  noisePerFloor: 8,
  noisePerCell: 4,
  quietCap: 30,
  peaceful: 6,
  homeHearsEvening: 1,
  officeHearsDay: 0.5,
  /** A home losing this much to noise gets a "zz" badge. */
  noisyAt: 8,

  // View
  viewFromFloor: 2,
  viewPerFloor: 1,
  viewMaxFloors: 8,
  viewWindow: 6,

  // Access
  accessBase: 6,
  accessPerFloor: 0.5,
  accessPerCell: 1,
  accessMin: -8,
  accessStairs: { 2: -2, 3: -6 } as Record<number, number>,
  accessOfficeWeight: 2,
  /** From this floor up, rooms can only be built where the elevator reaches. */
  elevatorNeededFrom: 4,

  // Elevator cars: each one serves this many rooms comfortably. Past that, everyone waits.
  carCapacity: 14,
  carMax: 3,
  carCost: 30_000,
  carUpkeep: 2_000,
  /** Access lost per room over capacity, on every elevator floor, up to this much. */
  longWaitMax: 5,

  // Stairs: a short cut for the rooms close to them, on their floor and the one below.
  stairsBonus: 3,
  stairsReach: 2,

  // Nearby
  reach: 3,
  homeFood: 6,
  homeGarden: 8,
  homeGym: 4,
  officeFood: 8,
  officeGym: 4,

  // Businesses
  cafeBase: 30,
  cafeByElevator: 15,
  cafePerOffice: 6,
  cafeMaxOffices: 5,
  restaurantBase: 25,
  restaurantPerView: 3,
  restaurantPerHome: 4,
  restaurantMaxHomes: 6,
  restaurantTerrace: 10,
  gymBase: 20,
  gymPerMember: 6,
  gymMaxMembers: 10,
  rivalPenalty: 15,

  /** Reaching this floor "tops out" the tower. */
  topOutFloor: 11,
};
