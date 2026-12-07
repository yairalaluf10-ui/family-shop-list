/** Size caps per group (abuse protection). Items count live ones (purchased included, deleted excluded); categories count custom ones only. */
export const GROUP_LIMITS = { items: 500, categories: 50 } as const;
export type GroupLimits = { items: number; categories: number };
