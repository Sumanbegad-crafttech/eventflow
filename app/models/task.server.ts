import type { TaskStatus } from "@prisma/client";
import type { z } from "zod";
import prisma from "../db.server";
import type { taskFormSchema } from "../lib/validation.server";

export type TaskInput = z.infer<typeof taskFormSchema>;

export async function createTask(shopId: string, input: TaskInput, db = prisma) {
  const event = await db.event.findFirst({
    where: { id: input.eventId, shopId },
    select: { id: true },
  });
  if (!event) {
    return null;
  }

  return db.task.create({
    data: {
      shopId,
      eventId: event.id,
      title: input.title,
      description: input.description,
      dueDate: input.dueDate,
      priority: input.priority,
      status: input.status,
      completedAt: input.status === "COMPLETED" ? new Date() : null,
    },
  });
}

export async function updateTask(
  shopId: string,
  taskId: string,
  input: TaskInput,
  db = prisma,
) {
  const [existing, targetEvent] = await Promise.all([
    db.task.findFirst({ where: { id: taskId, shopId }, select: { id: true } }),
    db.event.findFirst({ where: { id: input.eventId, shopId }, select: { id: true } }),
  ]);
  if (!existing || !targetEvent) {
    return null;
  }

  return db.task.update({
    where: { id: existing.id },
    data: {
      eventId: targetEvent.id,
      title: input.title,
      description: input.description,
      dueDate: input.dueDate,
      priority: input.priority,
      status: input.status,
      completedAt: input.status === "COMPLETED" ? new Date() : null,
    },
  });
}

export async function updateTaskStatus(
  shopId: string,
  taskId: string,
  status: TaskStatus,
  db = prisma,
) {
  const result = await db.task.updateMany({
    where: { id: taskId, shopId },
    data: {
      status,
      completedAt: status === "COMPLETED" ? new Date() : null,
    },
  });
  return result.count > 0;
}

export async function deleteTask(shopId: string, taskId: string, db = prisma) {
  const result = await db.task.deleteMany({
    where: { id: taskId, shopId },
  });
  return result.count > 0;
}
