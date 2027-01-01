// Every balance number lives here, so tuning never means touching the rules.
// All values are a first pass and need playtesting.

import type { RentLevel, UnitDef, UnitKind } from './types';

export const DEFS: Record<UnitKind, UnitDef> = {
  floor: {
    // Built first, then filled. An empty one earns nothing, so there is no need to punish leaving
    // one empty. At this price a tower takes the bot as long as it did before floors were built
    // on their own (measured: 6.5 days to top out).
    kind: 'floor',
    name: 'Floor',
    role: 'structure',
    width: 11,
    cost: 10_000,
    income: 0,
    upkeep: 0,
    open: [],
    likes: 'Empty. Rooms can go anywhere on it.',
  },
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
    cost: 5_000,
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
    upkeep: 1_000,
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
    upkeep: 2_000,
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
    upkeep: 1_500,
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
    upkeep: 4_000,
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
    upkeep: 2_500,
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
  kiosk: {
    // Something for the single cell that two-wide rooms leave over. It has no feelings and
    // bothers nobody; it just earns a little, always the same.
    kind: 'kiosk',
    name: 'Kiosk',
    role: 'amenity',
    width: 1,
    cost: 4_000,
    income: 500,
    upkeep: 0,
    open: [],
    likes: 'Fits a spare cell. Earns a little.',
  },

  // From here on: rooms that arrive one at a time once the tower has topped out. Each asks a new
  // question about where things go, and floors 12 to 15 are there to put them on.
  daycare: {
    kind: 'daycare',
    name: 'Daycare',
    role: 'business',
    width: 3,
    cost: 48_000,
    income: 7_000,
    upkeep: 2_000,
    open: [{ from: 7, to: 18 }],
    likes: 'Homes within 3 floors. Loud by day, silent at night.',
    noise: { level: 20, day: true, evening: false, label: 'daycare' },
  },
  flowers: {
    kind: 'flowers',
    name: 'Flower shop',
    role: 'business',
    width: 2,
    cost: 30_000,
    income: 5_000,
    upkeep: 1_500,
    open: [{ from: 8, to: 19 }],
    likes: 'A sky garden and homes within 3 floors.',
  },
  hotel: {
    kind: 'hotel',
    name: 'Hotel',
    role: 'business',
    width: 5,
    cost: 150_000,
    income: 15_000,
    upkeep: 5_000,
    open: [],
    likes: 'A view, quiet evenings, food close by. Different every night.',
  },
  grocery: {
    kind: 'grocery',
    name: 'Grocery',
    role: 'business',
    width: 3,
    cost: 60_000,
    income: 8_000,
    upkeep: 2_500,
    open: [{ from: 8, to: 22 }],
    likes: 'Floors 2 and 3. Feeds homes within 5 floors. One per tower.',
  },
  bookshop: {
    kind: 'bookshop',
    name: 'Bookshop',
    role: 'business',
    width: 2,
    cost: 32_000,
    income: 5_000,
    upkeep: 1_500,
    open: [{ from: 9, to: 20 }],
    likes: 'Quiet days and a café within 3 floors.',
  },
  karaoke: {
    kind: 'karaoke',
    name: 'Karaoke',
    role: 'business',
    width: 4,
    cost: 90_000,
    income: 12_000,
    upkeep: 4_000,
    open: [{ from: 18, to: 24 }],
    likes: 'Restaurants love one nearby. Very loud in the evening.',
    noise: { level: 30, day: false, evening: true, label: 'karaoke' },
  },
  penthouse: {
    kind: 'penthouse',
    name: 'Penthouse',
    role: 'home',
    width: 5,
    cost: 180_000,
    income: 15_000,
    upkeep: 4_000,
    open: [],
    likes: 'Only the very top floor will do.',
  },
  family: {
    kind: 'family',
    name: 'Family home',
    role: 'home',
    width: 3,
    cost: 40_000,
    income: 6_600,
    upkeep: 1_600,
    open: [],
    likes: 'A garden and a daycare close by. Hears noise twice as loud.',
  },
};

/** Everything people live in. */
export const HOMES = (Object.keys(DEFS) as UnitKind[]).filter((k) => DEFS[k].role === 'home');

/** The rooms that arrive after topping out, in order. */
export const LATE_ROOMS: UnitKind[] = ['daycare', 'flowers', 'hotel', 'karaoke', 'bookshop', 'grocery', 'penthouse', 'family'];

export interface LiftDef {
  name: string;
  /** What it costs to upgrade to this from the one before. */
  price: number;
  maxCars: number;
  /** Rooms each car serves comfortably. Past that, everyone waits. */
  perCar: number;
  /** Access a room loses for every floor it is above the lobby. */
  perFloor: number;
  /** One line for the upgrade button. */
  pitch: string;
}

/**
 * The elevator comes in three kinds, bought in order. Running costs are the same for all,
 * so an upgrade never makes a day cost more. Rooms get upgrades of the same shape later:
 * one level, bought from the inspector, one effect, no extra running cost.
 */
export const ELEVATORS: LiftDef[] = [
  { name: 'Standard', price: 0, maxCars: 2, perCar: 14, perFloor: 0.5, pitch: '' },
  { name: 'Express', price: 150_000, maxCars: 3, perCar: 20, perFloor: 0.25, pitch: '3 cars, 20 rooms each. High floors lose half as much Access' },
  { name: 'Sky', price: 300_000, maxCars: 4, perCar: 28, perFloor: 0, pitch: '4 cars, 28 rooms each. No floor is too high' },
];

/** The order rooms appear in the build tray, after Floor. */
export const BUILD_ORDER: UnitKind[] = ['apartment', 'office', 'cafe', 'kiosk', 'elevator', 'restaurant', 'garden', 'gym', 'stairs', ...LATE_ROOMS];

export type TrayTab = 'rooms' | 'shops' | 'building';

/** Once there are too many cards for one glance, the tray sorts them. Floor is in every group. */
export const TRAY_TABS: { id: TrayTab; label: string; kinds: UnitKind[] }[] = [
  { id: 'rooms', label: 'Rooms', kinds: ['apartment', 'family', 'penthouse', 'office', 'hotel'] },
  { id: 'shops', label: 'Shops', kinds: ['cafe', 'kiosk', 'restaurant', 'gym', 'daycare', 'flowers', 'grocery', 'bookshop', 'karaoke'] },
  { id: 'building', label: 'Building', kinds: ['elevator', 'stairs', 'garden'] },
];

export const RENT: Record<RentLevel, { income: number; mood: number; label: string }> = {
  low: { income: 0.8, mood: 8, label: 'Low' },
  normal: { income: 1, mood: 0, label: 'Normal' },
  high: { income: 1.25, mood: -10, label: 'High' },
};

export const TUNING = {
  /** Two floors and three homes, with nothing left over. */
  startCash: 80_000,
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

  // When someone leaves for good. None of this applies before the 'closing' step: a small tower
  // refills at once, so the early game forgives.
  /** Nights a room stays empty after its tenant or shop has gone. */
  vacantDays: 3,
  /** An ad costs this share of the room, and someone new comes within this many hours. */
  adShare: 0.15,
  adHours: 8,
  /** Nobody takes over a shop that would score below this. */
  reopenAt: 40,

  // Bad luck. Chance picks who and when; the player always has a few nights and a way out.
  troubleDays: 3,
  /** Nobody has bad luck in a tower with fewer tenants than this. */
  troubleFrom: 12,
  /** Days from one to the next, plus up to one more: with this many tenants or more, the shorter gap. */
  troubleGap: 3,
  troubleGapBig: 2,
  troubleBig: 20,
  /** Chance that someone behind on rent catches up without help. */
  catchUp: 0.5,
  /** Days after their rent was lowered before they can pay more again. */
  rentCapDays: 5,
  /** A firm that leaves for a bigger place says thank you with this share of the office's price. */
  outgrewShare: 0.1,
  outgrowAfterDays: 8,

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
  accessPerCell: 1,
  accessMin: -8,
  accessStairs: { 2: -2, 3: -6 } as Record<number, number>,
  accessOfficeWeight: 2,
  /** From this floor up, rooms can only be built where the elevator reaches. */
  elevatorNeededFrom: 4,

  // Extra elevator cars. How many fit and how many rooms each serves is in ELEVATORS.
  carCost: 30_000,
  carUpkeep: 2_000,
  /** Access lost per room over capacity, on every elevator floor, up to this much. */
  longWaitMax: 5,

  /** Earning rooms only start costing money to run once the tower has this many rooms. */
  upkeepFromRooms: 24,

  // Stairs: a short cut for the rooms close to them, on their floor and the one below.
  stairsBonus: 3,
  stairsReach: 2,

  // Nearby
  reach: 3,
  homeFood: 6,
  homeGarden: 8,
  homeGym: 4,
  homeDaycare: 4,
  /** A family gets more from a garden and a daycare, and hears everything twice as loud. */
  familyGarden: 14,
  familyDaycare: 12,
  familyHears: 2,
  /** A penthouse with a floor above it. */
  notOnTop: 45,
  officeFood: 8,
  officeGym: 4,

  // The grand lobby: homes and offices within reach of it (floors 2 to 4) like coming home to it.
  // Once, for good, with no running cost. Measured on a finished tower it adds about $3k a day,
  // so it is bought for the look and for the choice of who lives low down, not as an investment.
  grandLobbyCost: 250_000,
  grandLobby: 8,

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
  restaurantKaraoke: 10,
  daycareBase: 20,
  daycarePerHome: 6,
  daycareMaxHomes: 8,
  flowersBase: 25,
  flowersPerHome: 4,
  flowersMaxHomes: 6,
  flowersGarden: 20,
  hotelBase: 20,
  hotelPerView: 2,
  hotelFood: 14,
  /** Hotel rooms, one to a cell. All of them taken pays this many times the usual income. */
  hotelRooms: 5,
  hotelFull: 1.6,
  /** Rooms the elevator has to serve for one hotel. */
  hotelLoad: 3,
  groceryBase: 25,
  groceryLow: 20,
  groceryLowFloor: 3,
  groceryReach: 5,
  groceryPerHome: 3,
  groceryMaxHomes: 12,
  bookshopBase: 30,
  bookshopCafe: 15,
  bookshopPerVisitor: 2,
  bookshopMaxVisitors: 10,
  karaokeBase: 30,
  karaokeRestaurant: 14,
  karaokePerGuest: 4,
  karaokeMaxGuests: 10,

  /** A room on every floor up to this one "tops out" the tower. */
  topOutFloor: 11,

  /** Cash for a day's check-off on the weekly card. A gift, not income, so it never counts toward a money photo. */
  weeklyGift: 10_000,

  /** Days a family has to stay for the Old Friends photo. */
  oldFriendDays: 10,
  // Money photos. A full 11-floor tower earns about $202k a day and $13k in its best hour;
  // 15 floors reach about $285k and $18k. Deposits count, so a lucky hour of move-ins gets
  // one ordinary tower in six to $18k.
  bigDay: 200_000,
  busyHour: 18_000,
  goldenWeek: 1_750_000,
};
