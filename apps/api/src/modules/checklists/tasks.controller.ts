import { Controller, Inject } from '@nestjs/common';
import {
  taskRoutes,
  type CreateTaskInput,
  type MyTaskListQuery,
  type TaskListQuery,
  type UpdateTaskInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { TasksService } from './tasks.service.js';

@Controller()
export class TasksController {
  constructor(@Inject(TasksService) private readonly tasks: TasksService) {}

  @Contract(taskRoutes.list)
  list(
    @Tenant() t: TenantContext,
    @Input('params') p: { projectId: string },
    @Input('query') q: TaskListQuery,
  ) {
    return this.tasks.list(t, p.projectId, q);
  }

  @Contract(taskRoutes.mine)
  mine(@Tenant() t: TenantContext, @Input('query') q: MyTaskListQuery) {
    return this.tasks.mine(t, q);
  }

  @Contract(taskRoutes.create)
  create(
    @Tenant() t: TenantContext,
    @Input('params') p: { projectId: string },
    @Input('body') b: CreateTaskInput,
  ) {
    return this.tasks.create(t, p.projectId, b);
  }

  @Contract(taskRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: { taskId: string },
    @Input('body') b: UpdateTaskInput,
  ) {
    return this.tasks.update(t, p.taskId, b);
  }
}
