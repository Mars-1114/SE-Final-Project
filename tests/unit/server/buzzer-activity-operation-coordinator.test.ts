import { describe, expect, it } from "vitest";
import { ActivityOperationCoordinator } from "../../../src/server/buzzer-activity/operation-coordinator.js";

describe("ActivityOperationCoordinator", () => {
  it("settles equal-tick teacher controls first, then student groups by code", async () => {
    const coordinator = new ActivityOperationCoordinator();
    const execution: string[] = [];
    const receivedAt = 10_000.2;
    const g02 = coordinator.reserve(receivedAt, "G02");
    const teacher = coordinator.reserve(receivedAt, "");
    const g01 = coordinator.reserve(receivedAt, "G01");
    const invalidTeacher = coordinator.enqueue("teacher-control", "", teacher, async () => {
      execution.push("teacher-rejected");
      throw new Error("stale phase revision");
    });
    const secondGroup = coordinator.enqueue("student-batch", "G02", g02, async () => {
      execution.push("G02");
      return "ok";
    });
    const firstGroup = coordinator.enqueue("student-batch", "G01", g01, async () => {
      execution.push("G01");
      return "ok";
    });

    await expect(invalidTeacher).rejects.toThrow("stale phase revision");
    await expect(Promise.all([firstGroup, secondGroup])).resolves.toEqual(["ok", "ok"]);
    expect(execution).toEqual(["teacher-rejected", "G01", "G02"]);
  });

  it("keeps earlier receive ticks ahead of later controls and preserves same-group sequence", async () => {
    const coordinator = new ActivityOperationCoordinator();
    const execution: string[] = [];
    const early = coordinator.reserve(2_000.9, "G01");
    const late = coordinator.reserve(2_001.1, "");
    const laterSameGroup = coordinator.reserve(2_001.2, "G01");
    const jobs = [
      coordinator.enqueue("teacher-control", "", late, async () => { execution.push("pause"); }),
      coordinator.enqueue("student-batch", "G01", laterSameGroup, async () => { execution.push("later"); }),
      coordinator.enqueue("student-batch", "G01", early, async () => { execution.push("early"); }),
    ];
    await Promise.all(jobs);
    expect(execution).toEqual(["early", "pause", "later"]);
  });

  it("waits for a cutoff-tick admission that reaches the queue after expiry", async () => {
    const coordinator = new ActivityOperationCoordinator();
    const execution: string[] = [];
    const cutoff = 10_000;
    const studentAdmission = coordinator.reserve(cutoff, "G01");
    const expiryAdmission = coordinator.reserve(cutoff);
    const expiry = coordinator.enqueue("expiry", "", expiryAdmission, async () => { execution.push("expiry"); });

    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(execution).toEqual([]);

    const student = coordinator.enqueue("student-batch", "G01", studentAdmission, async () => { execution.push("student"); });
    await Promise.all([student, expiry]);
    expect(execution).toEqual(["student", "expiry"]);
  });

  it("applies a same-time teacher control before a batch even when it is enqueued later", async () => {
    const coordinator = new ActivityOperationCoordinator();
    const execution: string[] = [];
    const receivedAt = 20_000;
    const batchAdmission = coordinator.reserve(receivedAt, "G02");
    const teacherAdmission = coordinator.reserve(receivedAt);
    const batch = coordinator.enqueue("student-batch", "G02", batchAdmission, async () => { execution.push("student"); });

    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(execution).toEqual([]);

    const teacher = coordinator.enqueue("teacher-control", "", teacherAdmission, async () => { execution.push("teacher"); });
    await Promise.all([batch, teacher]);
    expect(execution).toEqual(["teacher", "student"]);
  });
});
