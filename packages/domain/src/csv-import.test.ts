import { describe, expect, it } from 'vitest';
import { csvCell, guessCustomerImportMapping, parseCsv } from './csv-import.js';

describe('parseCsv', () => {
  it('reads quoted fields with commas, escaped quotes and line breaks', () => {
    const text = '﻿Name,Notes\r\n"Smith, Jo","Said ""hi""\nthen left"\r\n\r\nBea,\n';
    expect(parseCsv(text)).toEqual([
      ['Name', 'Notes'],
      ['Smith, Jo', 'Said "hi"\nthen left'],
      ['Bea', ''],
    ]);
  });

  it('keeps a last row without a trailing newline and empty middle cells', () => {
    expect(parseCsv('a,b,c\n1,,3')).toEqual([
      ['a', 'b', 'c'],
      ['1', '', '3'],
    ]);
  });

  it('round-trips values written with csvCell', () => {
    const values = ['plain', 'a,b', 'say "x"', 'two\nlines'];
    expect(parseCsv(values.map(csvCell).join(','))).toEqual([values]);
  });
});

describe('guessCustomerImportMapping', () => {
  it('maps common headings regardless of case and punctuation, each field once', () => {
    expect(
      guessCustomerImportMapping([
        'First Name',
        'SURNAME',
        'E-mail',
        'Mobile',
        'Phone',
        'Street Address',
        'Zip',
        'Favourite colour',
      ]),
    ).toEqual(['firstName', 'lastName', 'email', 'phone', null, 'line1', 'postalCode', null]);
  });

  it('accepts the template column names as they are', () => {
    expect(guessCustomerImportMapping(['companyName', 'countryCode', 'serviceEmails'])).toEqual([
      'companyName',
      'countryCode',
      'serviceEmails',
    ]);
  });
});
