import type { Day } from "../day.ts";
import { dayToIndex, indexToDay } from "./time.ts";

export interface HolidayEntry {
  readonly day: Day;
  readonly nameZh: string;
  readonly nameEn: string;
}

export interface HolidayYearTable {
  readonly year: number;
  readonly notice: string;
  readonly publishedAt: Day;
  readonly sourceUrl: string;
  readonly holidays: readonly HolidayEntry[];
  readonly workdays: readonly HolidayEntry[];
}

function expandRanges(ranges: readonly (readonly [Day, Day, string, string])[]): readonly HolidayEntry[] {
  const entries: HolidayEntry[] = [];
  for (const [from, to, nameZh, nameEn] of ranges) {
    for (let idx = dayToIndex(from), end = dayToIndex(to); idx <= end; idx++) {
      entries.push({ day: indexToDay(idx), nameZh, nameEn });
    }
  }
  return entries;
}

function workdays(rows: readonly (readonly [Day, string, string])[]): readonly HolidayEntry[] {
  return rows.map(([day, nameZh, nameEn]) => ({ day, nameZh, nameEn }));
}

export const CN_HOLIDAY_2025: HolidayYearTable = {
  year: 2025,
  notice: "国办发明电〔2024〕12号",
  publishedAt: "2024-11-12",
  sourceUrl: "https://www.gov.cn/zhengce/zhengceku/202411/content_6986383.htm",
  holidays: expandRanges([
    ["2025-01-01", "2025-01-01", "元旦", "New Year's Day"],
    ["2025-01-28", "2025-02-04", "春节", "Spring Festival"],
    ["2025-04-04", "2025-04-06", "清明节", "Qingming Festival"],
    ["2025-05-01", "2025-05-05", "劳动节", "Labor Day"],
    ["2025-05-31", "2025-06-02", "端午节", "Dragon Boat Festival"],
    ["2025-10-01", "2025-10-08", "国庆节、中秋节", "National Day & Mid-Autumn Festival"],
  ]),
  workdays: workdays([
    ["2025-01-26", "春节调休补班", "Spring Festival adjusted workday"],
    ["2025-02-08", "春节调休补班", "Spring Festival adjusted workday"],
    ["2025-04-27", "劳动节调休补班", "Labor Day adjusted workday"],
    ["2025-09-28", "国庆节、中秋节调休补班", "National Day & Mid-Autumn adjusted workday"],
    ["2025-10-11", "国庆节、中秋节调休补班", "National Day & Mid-Autumn adjusted workday"],
  ]),
};

export const CN_HOLIDAY_2026: HolidayYearTable = {
  year: 2026,
  notice: "国办发明电〔2025〕7号",
  publishedAt: "2025-11-04",
  sourceUrl: "https://www.gov.cn/zhengce/zhengceku/202511/content_7047091.htm",
  holidays: expandRanges([
    ["2026-01-01", "2026-01-03", "元旦", "New Year's Day"],
    ["2026-02-15", "2026-02-23", "春节", "Spring Festival"],
    ["2026-04-04", "2026-04-06", "清明节", "Qingming Festival"],
    ["2026-05-01", "2026-05-05", "劳动节", "Labor Day"],
    ["2026-06-19", "2026-06-21", "端午节", "Dragon Boat Festival"],
    ["2026-09-25", "2026-09-27", "中秋节", "Mid-Autumn Festival"],
    ["2026-10-01", "2026-10-07", "国庆节", "National Day"],
  ]),
  workdays: workdays([
    ["2026-01-04", "元旦调休补班", "New Year's Day adjusted workday"],
    ["2026-02-14", "春节调休补班", "Spring Festival adjusted workday"],
    ["2026-02-28", "春节调休补班", "Spring Festival adjusted workday"],
    ["2026-05-09", "劳动节调休补班", "Labor Day adjusted workday"],
    ["2026-09-20", "国庆节调休补班", "National Day adjusted workday"],
    ["2026-10-10", "国庆节调休补班", "National Day adjusted workday"],
  ]),
};

export const CN_HOLIDAY_2027: HolidayYearTable = {
  year: 2027,
  notice: "国办发明电〔2026〕10号",
  publishedAt: "2026-11-05",
  sourceUrl: "https://www.gov.cn/zhengce/zhengceku/202611/content_7085102.htm",
  holidays: expandRanges([
    ["2027-01-01", "2027-01-03", "元旦", "New Year's Day"],
    ["2027-02-05", "2027-02-13", "春节", "Spring Festival"],
    ["2027-04-03", "2027-04-05", "清明节", "Qingming Festival"],
    ["2027-05-01", "2027-05-05", "劳动节", "Labor Day"],
    ["2027-06-09", "2027-06-09", "端午节", "Dragon Boat Festival"],
    ["2027-09-15", "2027-09-15", "中秋节", "Mid-Autumn Festival"],
    ["2027-10-01", "2027-10-07", "国庆节", "National Day"],
  ]),
  workdays: workdays([
    ["2027-01-31", "春节调休补班", "Spring Festival adjusted workday"],
    ["2027-02-14", "春节调休补班", "Spring Festival adjusted workday"],
    ["2027-05-08", "劳动节调休补班", "Labor Day adjusted workday"],
    ["2027-09-26", "国庆节调休补班", "National Day adjusted workday"],
    ["2027-10-09", "国庆节调休补班", "National Day adjusted workday"],
  ]),
};

export const CN_HOLIDAY_TABLES: Readonly<Record<number, HolidayYearTable>> = {
  2025: CN_HOLIDAY_2025,
  2026: CN_HOLIDAY_2026,
  2027: CN_HOLIDAY_2027,
};
