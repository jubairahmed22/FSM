'use client';

import { createContext, useContext, useMemo } from 'react';
import { displayFormatter, type DisplayFormat, type DisplayFormatter } from '@fsm/domain';

const DisplayFormatContext = createContext<DisplayFormat | null>(null);

/** Gives client components the organization's date and time formats (ORG-002, CFG-001). */
export function DisplayFormatProvider({
  value,
  children,
}: {
  value: DisplayFormat;
  children: React.ReactNode;
}) {
  return <DisplayFormatContext.Provider value={value}>{children}</DisplayFormatContext.Provider>;
}

/** The formatter for the organization; pass a zone for a visit booked in another one. */
export function useDisplayFormat(timeZone?: string): DisplayFormatter {
  const format = useContext(DisplayFormatContext);
  if (!format) throw new Error('useDisplayFormat needs a DisplayFormatProvider above it.');
  return useMemo(
    () => displayFormatter(timeZone ? { ...format, timeZone } : format),
    [format, timeZone],
  );
}
