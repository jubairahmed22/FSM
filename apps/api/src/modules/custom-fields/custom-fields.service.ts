import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateCustomFieldInput,
  CustomField,
  CustomFieldDisplay,
  UpdateCustomFieldInput,
} from '@fsm/contracts';
import {
  and,
  asc,
  customFieldDefinitions,
  eq,
  recordAuditEvent,
  sql,
  withTenant,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import {
  applyCustomValues,
  checkOptionChange,
  displayCustomValue,
  MAX_CUSTOM_FIELDS_PER_ENTITY,
  type CustomFieldEntity,
  type CustomFieldRule,
  type CustomFieldValues,
  type SelectOption,
} from '@fsm/domain';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';

type Row = typeof customFieldDefinitions.$inferSelect;

const notFound = () => new ApiError(404, 'custom_field_not_found', 'Custom field not found.');
const invalid = (path: string, code: string, message: string) =>
  new RequestValidationError([{ path, code, message }]);

const toRule = (r: Row): CustomFieldRule => ({
  id: r.id,
  label: r.label,
  type: r.fieldType,
  required: r.required,
  status: r.status,
  options: r.options,
});

const present = (r: Row): CustomField => ({
  id: r.id,
  entity: r.entity,
  type: r.fieldType,
  label: r.label,
  helpText: r.helpText,
  required: r.required,
  visibility: r.visibility,
  options: r.options,
  position: r.position,
  status: r.status,
  version: r.version,
  updatedAt: r.updatedAt.toISOString(),
});

function definitions(tx: Transaction, organizationId: string, entity: CustomFieldEntity) {
  return tx
    .select()
    .from(customFieldDefinitions)
    .where(
      and(
        eq(customFieldDefinitions.organizationId, organizationId),
        eq(customFieldDefinitions.entity, entity),
      ),
    )
    .orderBy(asc(customFieldDefinitions.position), asc(customFieldDefinitions.createdAt));
}

/**
 * CRM-006 (ADR-0004): validates `input` against the organization's fields for `entity` and
 * returns the record's new values, or throws a 400 naming each field
 * (`body.customFields.<fieldId>`). Customers and jobs call this on every write.
 */
export async function resolveCustomFields(
  tx: Transaction,
  organizationId: string,
  entity: CustomFieldEntity,
  stored: CustomFieldValues,
  input: Record<string, unknown> | undefined,
  mode: 'create' | 'update',
): Promise<CustomFieldValues> {
  if (mode === 'update' && (!input || Object.keys(input).length === 0)) return stored;
  const rows = await definitions(tx, organizationId, entity);
  const result = applyCustomValues(rows.map(toRule), stored, input, mode);
  if (!result.ok) {
    throw new RequestValidationError(
      result.problems.map((p) => ({
        path: `body.customFields.${p.fieldId}`,
        code: p.code,
        message: p.message,
      })),
    );
  }
  return result.values;
}

/** CRM-006: a job's filled-in, active, technician-visible fields, formatted for the visit view. */
export async function fieldVisibleCustomFields(
  tx: Transaction,
  organizationId: string,
  values: CustomFieldValues,
): Promise<CustomFieldDisplay[]> {
  if (Object.keys(values).length === 0) return [];
  const rows = await definitions(tx, organizationId, 'job');
  return rows
    .filter((r) => r.status === 'active' && r.visibility === 'field' && values[r.id] !== undefined)
    .map((r) => ({
      id: r.id,
      label: r.label,
      value: displayCustomValue(toRule(r), values[r.id]!),
    }));
}

function slug(label: string) {
  return label
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30);
}

/** Gives new options a key that is unique within the field and never changes afterwards. */
function withKeys(options: { key?: string; label: string; archived: boolean }[]): SelectOption[] {
  const used = new Set(options.flatMap((o) => (o.key ? [o.key] : [])));
  return options.map((o) => {
    if (o.key) return { key: o.key, label: o.label, archived: o.archived };
    const base = slug(o.label) || 'option';
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base}_${n}`;
    used.add(key);
    return { key, label: o.label, archived: o.archived };
  });
}

@Injectable()
export class CustomFieldsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    id: string,
    metadata: Record<string, unknown>,
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: 'custom_field',
      entityId: id,
      request: currentRequestContext(),
      metadata,
    });
  }

  list(
    tenant: TenantContext,
    query: { entity?: CustomFieldEntity; status: 'active' | 'archived' | 'all' },
  ): Promise<{ data: CustomField[] }> {
    return this.tx(tenant, async (tx) => {
      const rows = await tx
        .select()
        .from(customFieldDefinitions)
        .where(
          and(
            eq(customFieldDefinitions.organizationId, tenant.organizationId),
            query.entity ? eq(customFieldDefinitions.entity, query.entity) : undefined,
            query.status === 'all' ? undefined : eq(customFieldDefinitions.status, query.status),
          ),
        )
        .orderBy(
          asc(customFieldDefinitions.entity),
          asc(customFieldDefinitions.position),
          asc(customFieldDefinitions.createdAt),
        );
      return { data: rows.map(present) };
    });
  }

  /** Active labels are unique per entity (case-insensitive) so forms never show two alike. */
  private async checkLabel(
    tx: Transaction,
    tenant: TenantContext,
    entity: CustomFieldEntity,
    label: string,
    exceptId?: string,
  ) {
    const rows = await definitions(tx, tenant.organizationId, entity);
    const active = rows.filter((r) => r.status === 'active' && r.id !== exceptId);
    if (active.some((r) => r.label.toLowerCase() === label.toLowerCase())) {
      throw new ApiError(
        409,
        'custom_field_label_taken',
        `There is already a ${entity} field called “${label}”.`,
      );
    }
    return active;
  }

  private tooMany(entity: CustomFieldEntity) {
    return new ApiError(
      409,
      'custom_field_limit',
      `A ${entity} can have at most ${MAX_CUSTOM_FIELDS_PER_ENTITY} active fields. Archive one first.`,
    );
  }

  create(tenant: TenantContext, input: CreateCustomFieldInput): Promise<CustomField> {
    return this.tx(tenant, async (tx) => {
      // One writer at a time per organization keeps the label and count checks honest.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('custom_fields:' || ${tenant.organizationId}))`,
      );
      const active = await this.checkLabel(tx, tenant, input.entity, input.label);
      if (active.length >= MAX_CUSTOM_FIELDS_PER_ENTITY) throw this.tooMany(input.entity);
      const options = input.type === 'select' ? withKeys(input.options) : [];
      if (input.type === 'select') {
        const problem = checkOptionChange([], options);
        if (problem) throw invalid('body.options', 'invalid_options', problem);
      } else if (input.options.length > 0) {
        throw invalid('body.options', 'options_not_allowed', 'Only a choice field has options');
      }
      const position =
        input.position ?? active.reduce((max, r) => Math.max(max, r.position + 1), 0);
      const [row] = await tx
        .insert(customFieldDefinitions)
        .values({
          organizationId: tenant.organizationId,
          entity: input.entity,
          label: input.label,
          fieldType: input.type,
          helpText: input.helpText,
          required: input.required,
          visibility: input.visibility,
          options,
          position,
        })
        .returning();
      await this.audit(tx, tenant, 'custom_field.created', row!.id, {
        entity: row!.entity,
        label: row!.label,
        type: row!.fieldType,
        required: row!.required,
        visibility: row!.visibility,
      });
      return present(row!);
    });
  }

  update(tenant: TenantContext, id: string, input: UpdateCustomFieldInput): Promise<CustomField> {
    return this.tx(tenant, async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('custom_fields:' || ${tenant.organizationId}))`,
      );
      const [before] = await tx
        .select()
        .from(customFieldDefinitions)
        .where(
          and(
            eq(customFieldDefinitions.organizationId, tenant.organizationId),
            eq(customFieldDefinitions.id, id),
          ),
        )
        .for('update');
      if (!before) throw notFound();
      if (before.version !== input.version) {
        throw new ApiError(
          409,
          'edit_conflict',
          'Someone else changed this field. Reload to see their changes.',
        );
      }
      const { version: _version, options: optionInput, ...changes } = input;
      const status = changes.status ?? before.status;
      const label = changes.label ?? before.label;
      if (status === 'active') {
        const active = await this.checkLabel(tx, tenant, before.entity, label, id);
        if (before.status === 'archived' && active.length >= MAX_CUSTOM_FIELDS_PER_ENTITY) {
          throw this.tooMany(before.entity);
        }
      }
      let options: SelectOption[] | undefined;
      if (optionInput) {
        if (before.fieldType !== 'select') {
          throw invalid('body.options', 'options_not_allowed', 'Only a choice field has options');
        }
        const known = new Set(before.options.map((o) => o.key));
        const stray = optionInput.find((o) => o.key && !known.has(o.key));
        if (stray)
          throw invalid('body.options', 'unknown_option', 'Leave the key out for a new option');
        options = withKeys(optionInput);
        const problem = checkOptionChange(before.options, options);
        if (problem) throw invalid('body.options', 'invalid_options', problem);
      }
      const [row] = await tx
        .update(customFieldDefinitions)
        .set({
          ...changes,
          ...(options ? { options } : {}),
          ...(changes.status && changes.status !== before.status
            ? { archivedAt: changes.status === 'archived' ? new Date() : null }
            : {}),
          version: sql`${customFieldDefinitions.version} + 1`,
        })
        .where(
          and(
            eq(customFieldDefinitions.organizationId, tenant.organizationId),
            eq(customFieldDefinitions.id, id),
          ),
        )
        .returning();
      const changed: Record<string, { from: unknown; to: unknown }> = {};
      for (const key of [
        'label',
        'helpText',
        'required',
        'visibility',
        'position',
        'status',
      ] as const) {
        if (changes[key] !== undefined && changes[key] !== before[key]) {
          changed[key] = { from: before[key], to: changes[key] };
        }
      }
      if (options && JSON.stringify(options) !== JSON.stringify(before.options)) {
        changed.options = { from: before.options, to: options };
      }
      const action =
        changed.status && status === 'archived'
          ? 'custom_field.archived'
          : changed.status
            ? 'custom_field.restored'
            : 'custom_field.updated';
      await this.audit(tx, tenant, action, id, {
        entity: before.entity,
        label: row!.label,
        changes: changed,
      });
      return present(row!);
    });
  }
}
