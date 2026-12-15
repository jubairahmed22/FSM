import { describe, expect, it } from 'vitest';
import { describeMeasurement, measurementNeedsDevice } from './measurements.js';

describe('measurements [VIS-028]', () => {
  it('names the method and the device with the value', () => {
    expect(
      describeMeasurement({ value: 12.5, unit: 'm2', method: 'laser', device: 'GLM 50' }),
    ).toBe('12.5 m² · Laser distance meter (GLM 50)');
    expect(describeMeasurement({ value: 3.33333, unit: 'ft', method: 'tape', device: null })).toBe(
      '3.3333 ft · Tape measure',
    );
  });

  it('asks for the device only when a sensor took the value', () => {
    expect(measurementNeedsDevice('lidar_scan')).toBe(true);
    expect(measurementNeedsDevice('ar_estimate')).toBe(true);
    expect(measurementNeedsDevice('tape')).toBe(false);
  });
});
