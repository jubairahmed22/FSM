# Runbook: onboarding a new organization and importing customers

For support staff helping a new business get set up (PRD §17.3 GA gate, §19.3). The owner can do every step themselves; this runbook is for guiding them and for answering questions when something looks wrong.

## 1. Onboarding checklist

Work through these in order. Each step only needs the owner's account.

| Step                          | Where                    | What to check                                                                                                                                                                                      |
| ----------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Create the organization       | Sign-up flow             | Country, currency and time zone are right. Country becomes the default for imported addresses; time zone drives scheduling and dates. Changing currency later does not convert existing documents. |
| Business details and branding | Settings → Business      | Legal name, logo, document numbering prefixes, date and time format. These appear on quotes, invoices and reports.                                                                                 |
| Notifications                 | Settings → Notifications | Which customer emails go out automatically (visit reminders, on-the-way).                                                                                                                          |
| Request form                  | Settings → Request forms | Optional public form for new work.                                                                                                                                                                 |
| Checklists                    | Settings → Checklists    | Templates technicians complete on jobs.                                                                                                                                                            |
| Services                      | Services                 | Catalog items and prices used on quotes and invoices.                                                                                                                                              |
| Team                          | Team                     | Invite office staff and technicians with the right role. Technicians only see their own assigned work.                                                                                             |
| Customers                     | Customers → Import CSV   | See section 2. Do this before creating quotes or jobs so history attaches to the right records.                                                                                                    |

## 2. Importing customers from a spreadsheet

Needs the `customer.create` permission (owners, admins and dispatchers by default).

### Preparing the file

- Save the spreadsheet as **CSV** (comma separated, UTF-8). Excel: _File → Save As → CSV UTF-8_. Google Sheets: _File → Download → CSV_.
- One customer per row, with a heading row. Up to **1,000 rows per file**; split bigger lists into several files and import them one after another.
- **Download template** on the import screen gives every supported column with an example row. Existing exports from other tools usually work as they are: common headings (First Name, Surname, E-mail, Mobile, Street Address, Town, Zip, …) are matched automatically.

| Column                                                                                | Notes                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| customerType                                                                          | `individual` or `business` (also accepts person, residential, company, commercial). Blank: a row with only a company name is a business, otherwise an individual.                            |
| firstName, lastName, companyName                                                      | A business needs a company name; a person needs a first or last name.                                                                                                                        |
| email, phone                                                                          | Used to find duplicates. Phone may contain digits, spaces and + ( ) - . only.                                                                                                                |
| tags                                                                                  | Separated by `;` or `,`. Stored lower-case.                                                                                                                                                  |
| internalNotes                                                                         | Never shown to the customer.                                                                                                                                                                 |
| serviceEmails                                                                         | `yes`/`no` consent to reminders and other service emails. Blank means yes. Quotes and invoices are always sent.                                                                              |
| locationName, line1, line2, city, region, postalCode, countryCode, accessInstructions | Optional first service location. If any of line1, city or postal code is filled, line1 and city become required. countryCode is two letters (GB, US); blank uses the organization's country. |

### The three steps

1. **Choose file.** The screen shows the file name and row count. A file with no data rows or more than 1,000 rows is refused before anything is sent.
2. **Match your columns.** Each heading gets a suggested field or _Ignore_. Two columns cannot be matched to the same field. Changing a match clears any earlier check.
3. **Check rows**, then **Import**. The check saves nothing. Each row is marked:
   - **Ready**: will be created.
   - **Possible duplicate**: the email or phone matches an existing active customer (linked) or an earlier row in the same file. Skipped unless _Create anyway_ is ticked.
   - **Problem**: the reasons are listed per column. Never imported; fix the file and import those rows later.

Each row is imported on its own: one bad row never undoes the others. The result shows how many were created, skipped and not imported, with the row numbers of the ones not imported.

### What gets recorded

- Every created customer has a `customer.created` audit event with `source: csv_import`, the shared `importId` and its `importRow`. Duplicates created on purpose also record the override reason.
- The run itself is one `customer.imported` audit event with the counts (rows, created, skipped, failed). Find it under Settings → Audit.
- Each created customer emits the normal `customer.created` outbox event, so nothing about an imported customer differs from one typed in.

## 3. Support questions

**"Some rows were skipped as duplicates but they are different people."** Matching is by exact email or the same phone digits. Families sharing a phone or email are common. Import the file again with only those rows; in the check, tick _Create anyway_. The override is recorded on each customer.

**"The same phone number was not caught as a duplicate."** Phone matching compares digits exactly, so `+44 20 7946 0000` and `020 7946 0000` are different. Ask the customer to use one format in their file; merge records afterwards by archiving the extra one.

**"I imported the same file twice."** The second run marks every row as a possible duplicate and skips it unless _Create anyway_ was ticked. If it was, find the second run's `importId` in the audit log; those customers can be archived from their profiles. There is no bulk undo.

**"Accents or symbols look wrong."** The file was not saved as UTF-8. Save again as _CSV UTF-8_ and re-import the affected rows.

**"The import button says Import 0 customers."** Every row is either a problem or a duplicate. Fix the file or tick _Create anyway_ on the duplicates you want.

**"The file is bigger than 1,000 rows."** Split it. Later files see the customers created by earlier ones, so cross-file duplicates are still caught.
