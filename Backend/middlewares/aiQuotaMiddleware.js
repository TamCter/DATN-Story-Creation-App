const { runQuery } = require('../config/neo4j');

const DEFAULT_DAILY_AI_LIMIT = 40;
const DEFAULT_GUEST_DAILY_AI_LIMIT = 5;

function getDailyAiLimit() {
  const parsed = Number.parseInt(process.env.DAILY_AI_LIMIT || '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_DAILY_AI_LIMIT;
}

function getGuestDailyAiLimit() {
  const parsed = Number.parseInt(process.env.GUEST_DAILY_AI_LIMIT || '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_GUEST_DAILY_AI_LIMIT;
}

function getTodayDateKey() {
  // Use UTC+7 (Vietnam timezone) so daily reset happens at 00:00 local time
  const now = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Atomically reserves 1 daily AI quota unit in Neo4j (:DailyAIUsage).
 * Sends 401/429/503 and returns { ok: false } when reservation cannot be granted.
 */
async function reserveDailyAiQuota(req, res) {
  const isGuest = !req.user?.id && Boolean(req.isGuest);
  const quotaActorId = req.user?.id
    ? String(req.user.id)
    : isGuest
      ? `guest:${String(req.ip || 'unknown').trim()}`
      : '';

  if (!quotaActorId) {
    res.status(401).json({
      success: false,
      message: 'Yêu cầu đăng nhập để sử dụng tính năng AI.',
    });
    return { ok: false };
  }

  const limit = isGuest ? getGuestDailyAiLimit() : getDailyAiLimit();
  const date = getTodayDateKey();
  const now = Date.now();

  try {
    // Atomic increment-if-under-limit in Neo4j
    const records = await runQuery(
      `
      MERGE (q:DailyAIUsage { userId: $userId, date: $date })
      ON CREATE SET q.count = 0, q.updatedAt = $now
      WITH q
      WHERE q.count < $limit
      SET q.count = q.count + 1, q.updatedAt = $now
      RETURN q.count AS used
      `,
      { userId: quotaActorId, date, limit, now },
      'WRITE'
    );

    if (!records.length) {
      res.setHeader('X-AI-Quota-Limit', String(limit));
      res.setHeader('X-AI-Quota-Used', String(limit));
      res.setHeader('X-AI-Quota-Remaining', '0');
      res.status(429).json({
        success: false,
        code: 'DAILY_AI_QUOTA_EXCEEDED',
        message: isGuest
          ? `Bạn đã dùng hết hạn mức ${limit} lượt Phân tích & Tạo node ngoại tuyến trong ngày hôm nay. Hãy đăng nhập để nhận ${getDailyAiLimit()} lượt/ngày!`
          : `Bạn đã dùng hết hạn mức ${limit} lượt AI trong ngày hôm nay. Hạn mức sẽ tự động làm mới vào ngày mai.`,
        quota: { limit, used: limit, remaining: 0, date, isGuest },
      });
      return { ok: false };
    }

    const used = Number(records[0].used) || 1;
    const remaining = Math.max(0, limit - used);
    res.setHeader('X-AI-Quota-Limit', String(limit));
    res.setHeader('X-AI-Quota-Used', String(used));
    res.setHeader('X-AI-Quota-Remaining', String(remaining));
    req.aiQuota = { limit, used, remaining, date, isGuest };
    return { ok: true, quota: req.aiQuota };
  } catch (err) {
    console.error('[AI Quota] Không thể kiểm tra hạn mức ngày trên Neo4j:', err.message);
    res.setHeader('Retry-After', '10');
    res.status(503).json({
      success: false,
      code: 'AI_QUOTA_UNAVAILABLE',
      message: 'Hệ thống kiểm tra hạn mức AI đang tạm gián đoạn. Vui lòng thử lại sau ít giây.',
    });
    return { ok: false };
  }
}

/**
 * Atomic per-user daily AI quota middleware backed by Neo4j (:DailyAIUsage).
 * Blocks requests with HTTP 429 once a user exhausts their daily allowance,
 * or 503 if the quota backend is unavailable.
 */
async function enforceDailyAiQuota(req, res, next) {
  const result = await reserveDailyAiQuota(req, res);
  if (!result.ok) return;
  return next();
}

/**
 * GET /api/ai/quota — Returns current user's daily AI quota status.
 */
async function getDailyAiQuotaStatus(req, res, next) {
  const userId = req.user?.id;
  if (!userId) {
    return res.status(401).json({ success: false, message: 'Vui lòng đăng nhập.' });
  }
  const limit = getDailyAiLimit();
  const date = getTodayDateKey();
  try {
    const records = await runQuery(
      `
      MATCH (q:DailyAIUsage { userId: $userId, date: $date })
      RETURN q.count AS used
      LIMIT 1
      `,
      { userId, date },
      'READ'
    );
    const used = records.length ? Number(records[0].used) || 0 : 0;
    return res.json({
      success: true,
      data: {
        limit,
        used,
        remaining: Math.max(0, limit - used),
        date,
      },
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Refunds 1 daily AI quota unit when a request is served directly from cache (0 AI tokens used).
 */
async function refundDailyAiQuota(userId, date = getTodayDateKey()) {
  if (!userId) return;
  try {
    await runQuery(
      `
      MATCH (q:DailyAIUsage { userId: $userId, date: $date })
      WHERE q.count > 0
      SET q.count = q.count - 1, q.updatedAt = $now
      `,
      { userId, date, now: Date.now() },
      'WRITE'
    );
  } catch (err) {
    console.warn('[AI Quota] Không thể hoàn lượt quota cache:', err.message);
  }
}

module.exports = {
  enforceDailyAiQuota,
  getDailyAiQuotaStatus,
  refundDailyAiQuota,
  reserveDailyAiQuota,
};
