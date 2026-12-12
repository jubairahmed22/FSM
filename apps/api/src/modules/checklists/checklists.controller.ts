import { Controller, Inject } from '@nestjs/common';
import {
  checklistRoutes,
  type ChecklistAnswerInput,
  type ChecklistExceptionInput,
  type ChecklistReasonInput,
  type ChecklistTemplateListQuery,
  type CompleteJobInput,
  type CreateChecklistTemplateInput,
  type StartChecklistInput,
  type UpdateChecklistTemplateInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { ChecklistsService } from './checklists.service.js';

type TemplateParams = { templateId: string };
type RunParams = { runId: string };
type JobParams = { jobId: string };
type VersionBody = { version: number };

@Controller()
export class ChecklistsController {
  constructor(@Inject(ChecklistsService) private readonly checklists: ChecklistsService) {}

  @Contract(checklistRoutes.listTemplates)
  listTemplates(@Tenant() t: TenantContext, @Input('query') q: ChecklistTemplateListQuery) {
    return this.checklists.listTemplates(t, q);
  }

  @Contract(checklistRoutes.createTemplate)
  createTemplate(@Tenant() t: TenantContext, @Input('body') b: CreateChecklistTemplateInput) {
    return this.checklists.createTemplate(t, b);
  }

  @Contract(checklistRoutes.getTemplate)
  getTemplate(@Tenant() t: TenantContext, @Input('params') p: TemplateParams) {
    return this.checklists.getTemplate(t, p.templateId);
  }

  @Contract(checklistRoutes.updateTemplate)
  updateTemplate(
    @Tenant() t: TenantContext,
    @Input('params') p: TemplateParams,
    @Input('body') b: UpdateChecklistTemplateInput,
  ) {
    return this.checklists.updateTemplate(t, p.templateId, b);
  }

  @Contract(checklistRoutes.publishTemplate)
  publishTemplate(
    @Tenant() t: TenantContext,
    @Input('params') p: TemplateParams,
    @Input('body') b: VersionBody,
  ) {
    return this.checklists.publishTemplate(t, p.templateId, b.version);
  }

  @Contract(checklistRoutes.archiveTemplate)
  archiveTemplate(
    @Tenant() t: TenantContext,
    @Input('params') p: TemplateParams,
    @Input('body') b: VersionBody,
  ) {
    return this.checklists.setArchived(t, p.templateId, b.version, true);
  }

  @Contract(checklistRoutes.restoreTemplate)
  restoreTemplate(
    @Tenant() t: TenantContext,
    @Input('params') p: TemplateParams,
    @Input('body') b: VersionBody,
  ) {
    return this.checklists.setArchived(t, p.templateId, b.version, false);
  }

  @Contract(checklistRoutes.listRuns)
  listRuns(@Tenant() t: TenantContext, @Input('params') p: JobParams) {
    return this.checklists.listRuns(t, p.jobId);
  }

  @Contract(checklistRoutes.startRun)
  startRun(
    @Tenant() t: TenantContext,
    @Input('params') p: JobParams,
    @Input('body') b: StartChecklistInput,
  ) {
    return this.checklists.startRun(t, p.jobId, b);
  }

  @Contract(checklistRoutes.answer)
  answer(
    @Tenant() t: TenantContext,
    @Input('params') p: RunParams,
    @Input('body') b: ChecklistAnswerInput,
  ) {
    return this.checklists.answer(t, p.runId, b);
  }

  @Contract(checklistRoutes.exception)
  exception(
    @Tenant() t: TenantContext,
    @Input('params') p: RunParams,
    @Input('body') b: ChecklistExceptionInput,
  ) {
    return this.checklists.exception(t, p.runId, b);
  }

  @Contract(checklistRoutes.submit)
  submit(@Tenant() t: TenantContext, @Input('params') p: RunParams, @Input('body') b: VersionBody) {
    return this.checklists.submit(t, p.runId, b.version);
  }

  @Contract(checklistRoutes.reopen)
  reopen(
    @Tenant() t: TenantContext,
    @Input('params') p: RunParams,
    @Input('body') b: ChecklistReasonInput,
  ) {
    return this.checklists.reopen(t, p.runId, b);
  }

  @Contract(checklistRoutes.cancel)
  cancel(
    @Tenant() t: TenantContext,
    @Input('params') p: RunParams,
    @Input('body') b: ChecklistReasonInput,
  ) {
    return this.checklists.cancel(t, p.runId, b);
  }

  @Contract(checklistRoutes.pdf)
  pdf(@Tenant() t: TenantContext, @Input('params') p: RunParams) {
    return this.checklists.pdf(t, p.runId);
  }

  @Contract(checklistRoutes.signatures)
  signatures(@Tenant() t: TenantContext, @Input('params') p: JobParams) {
    return this.checklists.signatures(t, p.jobId);
  }

  @Contract(checklistRoutes.completion)
  completion(@Tenant() t: TenantContext, @Input('params') p: JobParams) {
    return this.checklists.completion(t, p.jobId);
  }

  @Contract(checklistRoutes.complete)
  complete(
    @Tenant() t: TenantContext,
    @Input('params') p: JobParams,
    @Input('body') b: CompleteJobInput,
  ) {
    return this.checklists.complete(t, p.jobId, b);
  }
}
