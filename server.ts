import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  addIncomeAdjustment,
  addJobPayRate,
  addJobPayrollRule,
  closePayrollCycle,
  createJob,
  createWorkSchedule,
  createWorkSession,
  deleteIncomeAdjustment,
  deleteJob,
  deleteJobPayrollRule,
  deleteWorkSchedule,
  deleteWorkSession,
  getMultiJobWorkspace,
  getOrCreateProfile,
  logAudit,
  reconcileMonthlySummary,
  recordPayrollCyclePayment,
  reopenPayrollCycle,
  syncJobCyclesForUser,
  toggleSummaryLock,
  updateJob,
  updateProfile,
  updateScheduleStatus,
  updateWorkSession,
  upsertJobCycleConfig,
} from './src/db/repository.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.get('/api/workspace', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const uid = req.user!.uid;
    const email = req.user!.email || '';
    const name = req.user!.name || '';
    await getOrCreateProfile(uid, email, name);
    const data = await getMultiJobWorkspace(uid);
    res.json(data);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Lỗi máy chủ.';
    res.status(500).json({ error: msg });
  }
});

app.put('/api/profile', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const updated = await updateProfile(req.user!.uid, req.body || {});
    res.json(updated);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Lỗi cập nhật hồ sơ.' });
  }
});

// Jobs CRUD
app.post('/api/jobs', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const body = req.body || {};
    if (!body.name || typeof body.name !== 'string') {
      return res.status(400).json({ error: 'Vui lòng nhập tên công việc.' });
    }
    const created = await createJob(req.user!.uid, {
      name: body.name,
      color: String(body.color ?? '#006341'),
      icon: String(body.icon ?? 'briefcase'),
      locationOrOrg: String(body.locationOrOrg ?? ''),
      description: String(body.description ?? ''),
      payModel: body.payModel ?? 'hourly',
      defaultRate: Number(body.defaultRate ?? 0),
      overtimeRate: Number(body.overtimeRate ?? 0),
      nightBonusPercent: Number(body.nightBonusPercent ?? 0),
      holidayMultiplier: Number(body.holidayMultiplier ?? 1),
      standardHoursPerDay: Number(body.standardHoursPerDay ?? 8),
      roundingRule: body.roundingRule ?? 'nearest_1000',
      notes: String(body.notes ?? ''),
      effectiveFrom: body.effectiveFrom ? String(body.effectiveFrom) : undefined,
    });
    res.status(201).json(created);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Lỗi tạo công việc.' });
  }
});

app.put('/api/jobs/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID không hợp lệ.' });
    const updated = await updateJob(req.user!.uid, id, req.body || {});
    res.json(updated);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Lỗi cập nhật công việc.' });
  }
});

app.delete('/api/jobs/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID không hợp lệ.' });
    const result = await deleteJob(req.user!.uid, id);
    res.json(result);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Lỗi xóa công việc.' });
  }
});

// Pay rates history
app.post('/api/jobs/:id/rates', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const jobId = Number(req.params.id);
    const body = req.body || {};
    if (!body.effectiveFrom) {
      return res.status(400).json({ error: 'Vui lòng chọn ngày hiệu lực.' });
    }
    const created = await addJobPayRate(req.user!.uid, jobId, {
      effectiveFrom: String(body.effectiveFrom),
      payModel: body.payModel ?? 'hourly',
      rateAmount: Number(body.rateAmount ?? 0),
      overtimeRate: Number(body.overtimeRate ?? 0),
      nightBonusPercent: Number(body.nightBonusPercent ?? 0),
      holidayMultiplier: Number(body.holidayMultiplier ?? 1),
      standardHoursPerDay: Number(body.standardHoursPerDay ?? 8),
      roundingRule: body.roundingRule ?? 'nearest_1000',
      note: String(body.note ?? ''),
    });
    res.status(201).json(created);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Lỗi cập nhật mức tiền công.' });
  }
});

// Planned Work Schedules
app.post('/api/schedules', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const body = req.body || {};
    if (!body.jobId || !body.workDate) {
      return res.status(400).json({ error: 'Thiếu công việc hoặc ngày dự kiến.' });
    }
    const created = await createWorkSchedule(req.user!.uid, {
      jobId: Number(body.jobId),
      workDate: String(body.workDate),
      startTime: body.startTime ?? null,
      endTime: body.endTime ?? null,
      breakMinutes: Number(body.breakMinutes ?? 0),
      expectedHours: body.expectedHours !== undefined ? Number(body.expectedHours) : undefined,
      expectedUnits: body.expectedUnits !== undefined ? Number(body.expectedUnits) : undefined,
      rateOverride: body.rateOverride !== null && body.rateOverride !== undefined && body.rateOverride !== '' ? Number(body.rateOverride) : null,
      bonusAmount: Number(body.bonusAmount ?? 0),
      allowanceAmount: Number(body.allowanceAmount ?? 0),
      deductionAmount: Number(body.deductionAmount ?? 0),
      status: body.status ?? 'planned',
      notes: String(body.notes ?? ''),
    });
    res.status(201).json(created);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Lỗi tạo lịch dự kiến.' });
  }
});

app.patch('/api/schedules/:id/status', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const updated = await updateScheduleStatus(req.user!.uid, id, req.body?.status ?? 'missed');
    res.json(updated);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Lỗi cập nhật trạng thái lịch.' });
  }
});

app.delete('/api/schedules/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const result = await deleteWorkSchedule(req.user!.uid, id);
    res.json(result);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Lỗi xóa lịch dự kiến.' });
  }
});

// Confirmed Work Sessions
app.post('/api/sessions', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const body = req.body || {};
    if (!body.jobId || !body.workDate) {
      return res.status(400).json({ error: 'Thiếu công việc hoặc ngày làm việc.' });
    }
    const created = await createWorkSession(req.user!.uid, {
      jobId: Number(body.jobId),
      scheduleId: body.scheduleId ? Number(body.scheduleId) : null,
      workDate: String(body.workDate),
      startTime: body.startTime ?? null,
      endTime: body.endTime ?? null,
      breakMinutes: Number(body.breakMinutes ?? 0),
      overtimeMinutes: Number(body.overtimeMinutes ?? 0),
      manualHours: body.manualHours !== null && body.manualHours !== undefined && body.manualHours !== '' ? Number(body.manualHours) : null,
      quantityUnits: body.quantityUnits !== null && body.quantityUnits !== undefined && body.quantityUnits !== '' ? Number(body.quantityUnits) : null,
      isHoliday: Boolean(body.isHoliday),
      rateOverride: body.rateOverride !== null && body.rateOverride !== undefined && body.rateOverride !== '' ? Number(body.rateOverride) : null,
      bonusAmount: Number(body.bonusAmount ?? 0),
      allowanceAmount: Number(body.allowanceAmount ?? 0),
      deductionAmount: Number(body.deductionAmount ?? 0),
      status: body.status ?? 'confirmed',
      notes: String(body.notes ?? ''),
    });
    res.status(201).json(created);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Lỗi lưu thời gian làm việc.' });
  }
});

app.put('/api/sessions/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const body = req.body || {};
    const updated = await updateWorkSession(req.user!.uid, id, {
      jobId: Number(body.jobId),
      workDate: String(body.workDate),
      startTime: body.startTime ?? null,
      endTime: body.endTime ?? null,
      breakMinutes: Number(body.breakMinutes ?? 0),
      overtimeMinutes: Number(body.overtimeMinutes ?? 0),
      manualHours: body.manualHours !== null && body.manualHours !== undefined && body.manualHours !== '' ? Number(body.manualHours) : null,
      quantityUnits: body.quantityUnits !== null && body.quantityUnits !== undefined && body.quantityUnits !== '' ? Number(body.quantityUnits) : null,
      isHoliday: Boolean(body.isHoliday),
      rateOverride: body.rateOverride !== null && body.rateOverride !== undefined && body.rateOverride !== '' ? Number(body.rateOverride) : null,
      bonusAmount: Number(body.bonusAmount ?? 0),
      allowanceAmount: Number(body.allowanceAmount ?? 0),
      deductionAmount: Number(body.deductionAmount ?? 0),
      status: body.status ?? 'confirmed',
      notes: String(body.notes ?? ''),
    });
    res.json(updated);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Lỗi cập nhật bản ghi.' });
  }
});

app.delete('/api/sessions/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const result = await deleteWorkSession(req.user!.uid, id);
    res.json(result);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Lỗi xóa bản ghi.' });
  }
});

// Adjustments & Summaries
app.post('/api/adjustments', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const body = req.body || {};
    if (!body.title || !body.year || !body.month) {
      return res.status(400).json({ error: 'Thiếu thông tin khoản điều chỉnh.' });
    }
    const created = await addIncomeAdjustment(req.user!.uid, {
      jobId: body.jobId ? Number(body.jobId) : null,
      year: Number(body.year),
      month: Number(body.month),
      type: body.type ?? 'bonus',
      title: String(body.title),
      amount: Number(body.amount ?? 0),
      note: String(body.note ?? ''),
    });
    res.status(201).json(created);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Lỗi thêm điều chỉnh.' });
  }
});

app.delete('/api/adjustments/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const result = await deleteIncomeAdjustment(req.user!.uid, id);
    res.json(result);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Lỗi xóa điều chỉnh.' });
  }
});

app.post('/api/summaries/reconcile', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const body = req.body || {};
    const updated = await reconcileMonthlySummary(req.user!.uid, {
      year: Number(body.year),
      month: Number(body.month),
      actualReceived:
        body.actualReceived === null || body.actualReceived === undefined || body.actualReceived === ''
          ? null
          : Number(body.actualReceived),
      discrepancyNote: String(body.discrepancyNote ?? ''),
    });
    res.json(updated);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Lỗi đối chiếu thu nhập.' });
  }
});

app.post('/api/summaries/lock', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const body = req.body || {};
    const updated = await toggleSummaryLock(
      req.user!.uid,
      Number(body.year),
      Number(body.month),
      Boolean(body.isLocked),
    );
    res.json(updated);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Lỗi chốt tháng.' });
  }
});

// Job Cycle Config & Job-Specific Payroll Rules
app.put('/api/jobs/:id/cycle-config', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const jobId = Number(req.params.id);
    if (!Number.isInteger(jobId) || jobId <= 0) {
      return res.status(400).json({ error: 'ID công việc không hợp lệ.' });
    }
    const body = req.body || {};
    const updated = await upsertJobCycleConfig(req.user!.uid, jobId, {
      cycleType: body.cycleType ?? 'calendar_month',
      closingDay: Number(body.closingDay ?? 1),
      boundaryMode: body.boundaryMode ?? 'half_open',
      customStartDate: String(body.customStartDate ?? '2026-01-01'),
      customEndDate: String(body.customEndDate ?? '2026-01-31'),
      repeatMonthly: Boolean(body.repeatMonthly ?? true),
      weekStartDay: Number(body.weekStartDay ?? 1),
      cycleLengthDays: Number(body.cycleLengthDays ?? 14),
      anchorStartDate: String(body.anchorStartDate ?? '2026-01-01'),
      closingOffsetDays: Number(body.closingOffsetDays ?? 0),
      paymentOffsetDays: Number(body.paymentOffsetDays ?? 5),
      paymentDayOfMonth:
        body.paymentDayOfMonth !== null && body.paymentDayOfMonth !== undefined && body.paymentDayOfMonth !== ''
          ? Number(body.paymentDayOfMonth)
          : null,
    });
    res.json(updated);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Lỗi lưu cấu hình kỳ công.' });
  }
});

app.post('/api/jobs/:id/payroll-rules', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const jobId = Number(req.params.id);
    if (!Number.isInteger(jobId) || jobId <= 0) {
      return res.status(400).json({ error: 'ID công việc không hợp lệ.' });
    }
    const body = req.body || {};
    const created = await addJobPayrollRule(req.user!.uid, jobId, {
      payType: body.payType ?? 'hourly',
      hourlyRate: Number(body.hourlyRate ?? 0),
      dailyRate: Number(body.dailyRate ?? 0),
      shiftRate: Number(body.shiftRate ?? 0),
      monthlyRate: Number(body.monthlyRate ?? 0),
      unitRate: Number(body.unitRate ?? 0),
      packageRate: Number(body.packageRate ?? 0),
      standardHours: Number(body.standardHours ?? 8),
      standardShiftHours: Number(body.standardShiftHours ?? 8),
      standardWorkdays: Number(body.standardWorkdays ?? 26),
      convertHoursToWorkdays: Boolean(body.convertHoursToWorkdays ?? true),
      overtimeRules: body.overtimeRules ?? {
        ratePerHour: 0,
        multiplier: 1.5,
        holidayMultiplier: 1,
        dayOffMultiplier: 1.5,
        nightBonusPercent: 0,
        roundingRule: 'nearest_1000',
      },
      allowanceRules: Array.isArray(body.allowanceRules) ? body.allowanceRules : [],
      deductionRules: Array.isArray(body.deductionRules) ? body.deductionRules : [],
      effectiveFrom: String(body.effectiveFrom ?? '2026-01-01'),
      effectiveTo: body.effectiveTo ? String(body.effectiveTo) : null,
      note: String(body.note ?? ''),
    });
    res.status(201).json(created);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Lỗi thêm quy tắc tính lương.' });
  }
});

app.delete('/api/payroll-rules/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const ruleId = Number(req.params.id);
    if (!Number.isInteger(ruleId) || ruleId <= 0) {
      return res.status(400).json({ error: 'ID quy tắc không hợp lệ.' });
    }
    const result = await deleteJobPayrollRule(req.user!.uid, ruleId);
    res.json(result);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Lỗi xóa quy tắc tính lương.' });
  }
});

// Payroll Cycles Lifecycle
app.post('/api/cycles/sync', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const jobId = req.body?.jobId ? Number(req.body.jobId) : undefined;
    await syncJobCyclesForUser(req.user!.uid, jobId);
    const data = await getMultiJobWorkspace(req.user!.uid);
    res.json({ payrollCycles: data.payrollCycles });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Lỗi đồng bộ kỳ công.' });
  }
});

app.post('/api/cycles/:id/close', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const cycleId = Number(req.params.id);
    if (!Number.isInteger(cycleId) || cycleId <= 0) {
      return res.status(400).json({ error: 'ID kỳ công không hợp lệ.' });
    }
    const result = await closePayrollCycle(req.user!.uid, cycleId, req.body?.note);
    res.json(result);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Lỗi chốt kỳ công.' });
  }
});

app.post('/api/cycles/:id/reopen', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const cycleId = Number(req.params.id);
    if (!Number.isInteger(cycleId) || cycleId <= 0) {
      return res.status(400).json({ error: 'ID kỳ công không hợp lệ.' });
    }
    const updated = await reopenPayrollCycle(req.user!.uid, cycleId, req.body?.reason);
    res.json(updated);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Lỗi mở khóa kỳ công.' });
  }
});

app.post('/api/cycles/:id/payment', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const cycleId = Number(req.params.id);
    if (!Number.isInteger(cycleId) || cycleId <= 0) {
      return res.status(400).json({ error: 'ID kỳ công không hợp lệ.' });
    }
    const body = req.body || {};
    const updated = await recordPayrollCyclePayment(req.user!.uid, cycleId, {
      actualIncome:
        body.actualIncome === null || body.actualIncome === undefined || body.actualIncome === ''
          ? null
          : Number(body.actualIncome),
      discrepancyNote: typeof body.discrepancyNote === 'string' ? body.discrepancyNote : undefined,
      markPaid: typeof body.markPaid === 'boolean' ? body.markPaid : undefined,
    });
    res.json(updated);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Lỗi cập nhật thanh toán kỳ công.' });
  }
});

app.get('/api/backup', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const data = await getMultiJobWorkspace(req.user!.uid);
    await logAudit({
      userUid: req.user!.uid,
      entityType: 'backup',
      action: 'EXPORT',
      summary: 'Xuất file sao lưu dữ liệu JSON',
    });
    res.json({ exportedAt: new Date().toISOString(), version: 2, data });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Lỗi xuất sao lưu.' });
  }
});

async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
