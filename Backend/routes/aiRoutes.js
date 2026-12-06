const express = require('express');
const { ipKeyGenerator, rateLimit } = require('express-rate-limit');
const router = express.Router();
const {
  analyzeChapterText,
  chatWithAI,
  clearChatHistory,
  generateChapterAndEvents,
  generateChapterStory,
  getChatHistory,
  saveChatHistory,
} = require('../controllers/aiController');
const { verifyToken, optionalVerifyToken } = require('../middlewares/authMiddleware');
const { enforceDailyAiQuota, getDailyAiQuotaStatus } = require('../middlewares/aiQuotaMiddleware');

const aiAnalyzeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `guest:${ipKeyGenerator(req.ip || 'anon')}`),
  message: {
    success: false,
    message: 'Bạn đang gửi quá nhiều yêu cầu phân tích chương. Hãy thử lại sau 1 phút.',
  },
  statusCode: 429,
});

const aiChatLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `user:${req.user.id}`,
  message: {
    success: false,
    message: 'Bạn đang gửi quá nhiều yêu cầu chat. Hãy thử lại sau 1 phút.',
  },
  statusCode: 429,
});

const aiChatAggregateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: () => 'global-ai-chat',
  message: {
    success: false,
    message: 'Hệ thống AI đang nhận quá nhiều yêu cầu. Hãy thử lại sau 1 phút.',
  },
  statusCode: 429,
});

const aiGuestAnalyzeAggregateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: () => 'global-ai-guest-analyze',
  message: {
    success: false,
    message: 'Hệ thống phân tích ngoại tuyến đang quá tải. Hãy thử lại sau 1 phút hoặc đăng nhập.',
  },
  statusCode: 429,
});

const analyzeAggregateLimiter = (req, res, next) => {
  if (!req.user?.id) {
    return aiGuestAnalyzeAggregateLimiter(req, res, next);
  }
  return aiChatAggregateLimiter(req, res, next);
};

const enforceChatQuota = (req, res, next) => {
  if (req.body?.mode === 'web_project_qa') {
    return next();
  }
  return enforceDailyAiQuota(req, res, next);
};

// Phân tích chương & tạo node hỗ trợ cả chế độ ngoại tuyến (với hạn mức thấp hơn)
router.post('/analyze-chapter', optionalVerifyToken, aiAnalyzeLimiter, analyzeAggregateLimiter, analyzeChapterText);

// Các tính năng AI khác (Chat, Dàn ý, Viết nháp, Tạo sự kiện) bắt buộc đăng nhập
router.use(verifyToken);
router.get('/quota', getDailyAiQuotaStatus);
router.get('/chat-history/:projectId', getChatHistory);
router.put('/chat-history/:projectId', saveChatHistory);
router.delete('/chat-history/:projectId', clearChatHistory);
router.post('/chat', aiChatLimiter, aiChatAggregateLimiter, enforceChatQuota, chatWithAI);
router.post('/generate-chapter-events', aiChatLimiter, aiChatAggregateLimiter, enforceDailyAiQuota, generateChapterAndEvents);
router.post('/generate-chapter-story', aiChatLimiter, aiChatAggregateLimiter, enforceDailyAiQuota, generateChapterStory);

module.exports = router;

