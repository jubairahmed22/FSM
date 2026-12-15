/**
 * VIS-028: measurements recorded on a work project. A browser cannot reach a phone's LiDAR
 * sensor, so the web app records values measured by hand or imported from a scanning app, and
 * every value says how and with what it was measured. Nothing here is certified survey data.
 */
export const MEASUREMENT_METHODS = [
  'tape',
  'laser',
  'wheel',
  'lidar_scan',
  'ar_estimate',
  'plan_drawing',
  'other',
] as const;
export type MeasurementMethod = (typeof MEASUREMENT_METHODS)[number];

export const MEASUREMENT_METHOD_LABELS: Record<MeasurementMethod, string> = {
  tape: 'Tape measure',
  laser: 'Laser distance meter',
  wheel: 'Measuring wheel',
  lidar_scan: 'LiDAR scan (imported)',
  ar_estimate: 'AR estimate (imported)',
  plan_drawing: 'Taken from a plan or drawing',
  other: 'Other',
};

/** Methods whose values came from a device sensor and need the device named. */
export const SENSOR_MEASUREMENT_METHODS: readonly MeasurementMethod[] = [
  'laser',
  'lidar_scan',
  'ar_estimate',
];

export const MEASUREMENT_UNITS = [
  'mm',
  'cm',
  'm',
  'in',
  'ft',
  'yd',
  'm2',
  'ft2',
  'm3',
  'ft3',
] as const;
export type MeasurementUnit = (typeof MEASUREMENT_UNITS)[number];

export const MEASUREMENT_UNIT_LABELS: Record<MeasurementUnit, string> = {
  mm: 'mm',
  cm: 'cm',
  m: 'm',
  in: 'in',
  ft: 'ft',
  yd: 'yd',
  m2: 'm²',
  ft2: 'ft²',
  m3: 'm³',
  ft3: 'ft³',
};

/** Shown wherever measurements are listed or exported (PRD VIS-028 acceptance). */
export const MEASUREMENT_DISCLAIMER =
  'Field measurements for job planning only. They are not certified survey data.';

/** Largest value accepted; anything bigger is almost certainly a typing slip. */
export const MEASUREMENT_MAX_VALUE = 1_000_000;

export function measurementNeedsDevice(method: MeasurementMethod): boolean {
  return SENSOR_MEASUREMENT_METHODS.includes(method);
}

/** "12.5 m² · Laser distance meter (Bosch GLM 50)" */
export function describeMeasurement(m: {
  value: number;
  unit: MeasurementUnit;
  method: MeasurementMethod;
  device: string | null;
}): string {
  const value = `${Number(m.value.toFixed(4))} ${MEASUREMENT_UNIT_LABELS[m.unit]}`;
  const method = MEASUREMENT_METHOD_LABELS[m.method];
  return m.device ? `${value} · ${method} (${m.device})` : `${value} · ${method}`;
}
