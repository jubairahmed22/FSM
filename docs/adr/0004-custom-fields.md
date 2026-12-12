# ADR-0004: Custom fields as typed JSONB values with versioned definitions

- **Status:** Accepted
- **Date:** 2026-12-12
- **PRD refs:** CRM-006, CFG-002, §8 (data model), §11.2 (RLS)

## Context

CRM-006 asks for custom fields by entity, with typed values and configured visibility; definitions must validate type and requiredness, and deleting a field must not destroy historical values. CFG-002 adds that configuration changes are validated and versioned, and existing records keep their historical meaning. The traceability matrix held CRM-006 back for a choice between an entity-attribute-value (EAV) table and typed JSONB on the record.

## Decision

- **Definitions** live in `custom_field_definitions` (organization, entity, label, type, options, required, visibility, position, status, version). The entity is `customer` or `job` for now. Rows are never deleted: a field is archived and can be restored. Changes use optimistic version checks and are audited with before and after values.
- **Values** live on the record itself, in a `custom_fields` JSONB object keyed by the definition id: `{"<definition uuid>": <value>}`. Reading a record is one row; no join per field.
- **Types** are `text`, `long_text`, `number`, `date`, `checkbox` and `select`. Values are validated by one pure function in `@fsm/domain` that the API calls on every write: numbers are decimal strings, dates ISO dates, select values an option key.
- **Historical meaning is kept by construction:**
  - A field's type cannot change after creation, so a stored value never changes meaning.
  - Select options have stable keys. Renaming an option relabels it everywhere; "removing" one archives it, so it can no longer be chosen but existing values still show its label.
  - Archiving a field hides it from forms, keeps every stored value and shows them again if it is restored. Values for unknown or archived fields are left untouched by writes.
- **Requiredness** applies to records created in the office forms (`POST /customers`, `POST /jobs`) and to every write that touches the field: a required field cannot be cleared. Records created by other paths (quote conversion, CSV import, the public request form, recurring series) and records created before a field became required start empty and are not forced to fill it in when something else is edited. An unticked yes/no field is an answer, so requiring one never blocks a save.
- **Visibility** is `office` (staff screens only) or `field` (also shown read-only to the assigned technician on the visit). Customer-facing documents never show custom fields.
- RLS (tenant policy) applies to the definitions table like every tenant table; the values ride on rows that are already tenant- and branch-scoped.

## Consequences

- No reporting or filtering by custom field yet; JSONB allows a GIN index later without a migration of the data.
- An EAV table would make per-field queries easier but every record read heavier; revisit if custom-field reports become a requirement.
- Custom statuses (CFG-002) are not covered: job and visit statuses drive scheduling, field and billing rules, so labels on top of them need their own decision. Industry templates wait on D-2.
