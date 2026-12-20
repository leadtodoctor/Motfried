'use client';

import { useEffect, useState } from 'react';
import { apiRequest } from './http';

/** GET /date-floors: the first Cairo day ('YYYY-MM-DD') each doctor, campaign and person (user id) has anything in the company. */
export interface DateFloors {
  doctors: Record<string, string>;
  campaigns: Record<string, string>;
  users: Record<string, string>;
}

const EMPTY: DateFloors = { doctors: {}, campaigns: {}, users: {} };
let cache: { at: number; p: Promise<DateFloors> } | null = null;

/** The company's date floors, fetched once a minute at most and shared by every page; empty until they arrive (or if refused). */
export function useDateFloors(): DateFloors {
  const [floors, setFloors] = useState<DateFloors>(EMPTY);
  useEffect(() => {
    if (!cache || Date.now() - cache.at > 60_000) {
      cache = { at: Date.now(), p: apiRequest<DateFloors>('/date-floors').then((f) => ({ ...EMPTY, ...f })).catch(() => EMPTY) };
    }
    let live = true;
    void cache.p.then((f) => live && setFloors(f));
    return () => { live = false; };
  }, []);
  return floors;
}

/**
 * The first day a filter can reach: the latest start among the doctor, campaign and person chosen (each one's own days
 * begin on the day it joined), or undefined when none is chosen or known. Date fields take it as `min`.
 */
export function floorOf(floors: DateFloors, pick: { doctor?: string | number | null; campaign?: string | number | null; user?: string | number | null }): string | undefined {
  const days = [
    pick.doctor != null && pick.doctor !== '' ? floors.doctors[String(pick.doctor)] : undefined,
    pick.campaign != null && pick.campaign !== '' ? floors.campaigns[String(pick.campaign)] : undefined,
    pick.user != null && pick.user !== '' ? floors.users[String(pick.user)] : undefined,
  ].filter((d): d is string => !!d);
  return days.length ? days.sort()[days.length - 1] : undefined;
}

/** The later of two floors. */
export const laterDay = (a: string | undefined, b: string | undefined) => (a && b ? (a > b ? a : b) : a || b);
