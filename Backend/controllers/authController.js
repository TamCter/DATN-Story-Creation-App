const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { runQuery } = require('../config/neo4j');
const { JWT_SECRET, isDisabledAccount } = require('../middlewares/authMiddleware');

const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';

const GMAIL_DOMAIN = '@gmail.com';
const GMAIL_LOCAL_REGEX = /^[a-z0-9](?:[a-z0-9.]*[a-z0-9])?$/;

function getBypassCredentials() {
  if (process.env.NODE_ENV === 'production') {
    return { email: '', password: '' };
  }
  return {
    email: String(process.env.AUTH_BYPASS_EMAIL || '').trim().toLowerCase(),
    password: String(process.env.AUTH_BYPASS_PASSWORD || ''),
  };
}

function isValidGmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean.endsWith(GMAIL_DOMAIN)) return false;
  const local = clean.slice(0, -GMAIL_DOMAIN.length);
  if (local.length < 6 || local.length > 30) return false;
  if (local.includes('..')) return false;
  return GMAIL_LOCAL_REGEX.test(local);
}

function isValidStrongPassword(password) {
  if (typeof password !== 'string') return false;
  return password.length >= 8 && /[a-zA-Z]/.test(password) && /\d/.test(password);
}

function serializeUser(user, stats) {
  return {
    id: user.id,
    penName: user.penName,
    email: user.email,
    bio: user.bio || '',
    favoriteGenre: user.favoriteGenre || '',
    createdAt: user.createdAt,
    ...(stats ? { stats } : {}),
  };
}

/**
 * Đăng ký tài khoản người dùng mới
 */
async function register(req, res, next) {
  try {
    const { penName, email, password } = req.body || {};

    if (!penName || !penName.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Bút danh là bắt buộc.',
      });
    }

    const cleanPenName = penName.trim();
    if (cleanPenName.length < 2 || cleanPenName.length > 50) {
      return res.status(400).json({
        success: false,
        message: 'Bút danh phải từ 2 đến 50 ký tự.',
      });
    }

    if (!email || !email.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Địa chỉ Gmail là bắt buộc.',
      });
    }

    const cleanEmail = email.trim().toLowerCase();
    if (isDisabledAccount({ email: cleanEmail })) {
      return res.status(409).json({
        success: false,
        message: 'Email này đã được sử dụng. Vui lòng đăng nhập hoặc dùng Gmail khác.',
      });
    }

    if (!isValidGmail(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng sử dụng địa chỉ Gmail thật hợp lệ (6-30 ký tự trước @gmail.com, ví dụ: tacgia123@gmail.com).',
      });
    }

    if (!isValidStrongPassword(password)) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu phải có ít nhất 8 ký tự, bao gồm cả chữ cái và chữ số.',
      });
    }

    // Băm mật khẩu với bcrypt cost factor tối thiểu 10
    const passwordHash = await bcrypt.hash(password, 10);
    const userId = `user-${crypto.randomUUID().slice(0, 8)}`;
    const now = Date.now();

    const createQuery = `
      CREATE (u:User {
        id: $id,
        penName: $penName,
        email: $email,
        bio: '',
        favoriteGenre: '',
        passwordHash: $passwordHash,
        createdAt: $createdAt,
        updatedAt: $createdAt
      })
      RETURN u
    `;

    let result;
    try {
      result = await runQuery(
        createQuery,
        {
          id: userId,
          penName: cleanPenName,
          email: cleanEmail,
          passwordHash,
          createdAt: now,
        },
        'WRITE'
      );
    } catch (dbError) {
      // Bắt lỗi trùng lặp email trực tiếp từ Constraint của Neo4j
      if (
        dbError.code === 'Neo.ClientError.Schema.ConstraintValidationFailed' ||
        dbError.message?.includes('already exists with label `User` and property `email`')
      ) {
        return res.status(409).json({
          success: false,
          message: 'Gmail này đã được đăng ký. Vui lòng đăng nhập hoặc dùng Gmail khác.',
        });
      }
      throw dbError;
    }

    const createdUser = result[0]?.u || {
      id: userId,
      penName: cleanPenName,
      email: cleanEmail,
      bio: '',
      favoriteGenre: '',
      createdAt: now,
    };

    // Tạo JWT token
    const token = jwt.sign(
      {
        id: createdUser.id,
        email: createdUser.email,
        penName: createdUser.penName,
      },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );

    return res.status(201).json({
      success: true,
      message: 'Đăng ký tài khoản thành công!',
      data: {
        user: serializeUser(createdUser),
        token,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Đăng nhập người dùng bằng Gmail và mật khẩu
 */
async function login(req, res, next) {
  try {
    const { email, password } = req.body || {};

    if (!email || !email.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập địa chỉ Gmail.',
      });
    }

    const cleanEmail = email.trim().toLowerCase();
    const bypass = getBypassCredentials();
    const isBypassEmail = Boolean(bypass.email && cleanEmail === bypass.email);

    if (!password) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập mật khẩu.',
      });
    }

    if (isDisabledAccount({ email: cleanEmail })) {
      return res.status(401).json({
        success: false,
        message: 'Email hoặc mật khẩu không chính xác.',
      });
    }

    const findQuery = `
      MATCH (u:User { email: $email })
      RETURN u
      LIMIT 1
    `;
    const records = await runQuery(findQuery, { email: cleanEmail }, 'READ');
    const matchesBypassPassword = Boolean(
      isBypassEmail && bypass.password && password === bypass.password
    );

    let user = records[0]?.u || null;
    let createdViaBypass = false;

    if (!user && matchesBypassPassword) {
      const passwordHash = await bcrypt.hash(bypass.password, 10);
      const userId = `user-${crypto.randomUUID().slice(0, 8)}`;
      const now = Date.now();
      const createdRows = await runQuery(
        `
        CREATE (u:User {
          id: $id,
          penName: $penName,
          email: $email,
          bio: '',
          favoriteGenre: '',
          passwordHash: $passwordHash,
          createdAt: $createdAt,
          updatedAt: $createdAt
        })
        RETURN u
        `,
        {
          id: userId,
          penName: 'Tác giả',
          email: cleanEmail,
          passwordHash,
          createdAt: now,
        },
        'WRITE'
      );
      user = createdRows[0]?.u || {
        id: userId,
        penName: 'Tác giả',
        email: cleanEmail,
        bio: '',
        favoriteGenre: '',
        createdAt: now,
      };
      createdViaBypass = true;
    }

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Email hoặc mật khẩu không chính xác.',
      });
    }

    const isMatch = createdViaBypass || (await bcrypt.compare(password, user.passwordHash || ''));
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Email hoặc mật khẩu không chính xác.',
      });
    }

    const token = jwt.sign(
      {
        id: user.id,
        email: user.email,
        penName: user.penName,
      },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );

    return res.json({
      success: true,
      message: 'Đăng nhập thành công!',
      data: {
        user: serializeUser(user),
        token,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Lấy thông tin tài khoản hiện tại từ Token kèm thống kê tổng quan
 */
async function getMe(req, res, next) {
  try {
    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Không tìm thấy thông tin phiên làm việc.',
      });
    }

    const query = `
      MATCH (u:User { id: $id })
      OPTIONAL MATCH (u)-[:OWNS]->(p:Project)
      WITH u, collect(DISTINCT p) AS projects
      WITH u, projects, size(projects) AS projectCount
      OPTIONAL MATCH (c:Chapter)-[:BELONGS_TO]->(p1:Project)
      WHERE p1 IN projects
      WITH u, projects, projectCount, count(DISTINCT c) AS chapterCount
      OPTIONAL MATCH (n:StoryNode)-[:BELONGS_TO]->(p2:Project)
      WHERE p2 IN projects
      RETURN u,
             projectCount,
             chapterCount,
             count(DISTINCT n) AS nodeCount
      LIMIT 1
    `;
    const records = await runQuery(query, { id: userId }, 'READ');

    if (!records.length || !records[0]?.u) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy thông tin người dùng.',
      });
    }

    const row = records[0];
    const stats = {
      projectCount: Number(row.projectCount) || 0,
      chapterCount: Number(row.chapterCount) || 0,
      nodeCount: Number(row.nodeCount) || 0,
    };

    return res.json({
      success: true,
      data: {
        user: serializeUser(row.u, stats),
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Cập nhật thông tin hồ sơ tác giả (penName, bio, favoriteGenre)
 */
async function updateProfile(req, res, next) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Vui lòng đăng nhập để cập nhật hồ sơ.',
      });
    }

    const { penName, bio, favoriteGenre } = req.body || {};
    const cleanPenName = typeof penName === 'string' ? penName.trim() : '';
    if (cleanPenName.length < 2 || cleanPenName.length > 50) {
      return res.status(400).json({
        success: false,
        message: 'Bút danh phải từ 2 đến 50 ký tự.',
      });
    }

    const cleanBio = typeof bio === 'string' ? bio.trim() : '';
    if (cleanBio.length > 300) {
      return res.status(400).json({
        success: false,
        message: 'Giới thiệu bản thân không được vượt quá 300 ký tự.',
      });
    }

    const cleanGenre = typeof favoriteGenre === 'string' ? favoriteGenre.trim() : '';
    if (cleanGenre.length > 100) {
      return res.status(400).json({
        success: false,
        message: 'Thể loại sở trường không được vượt quá 100 ký tự.',
      });
    }

    const records = await runQuery(
      `
      MATCH (u:User { id: $id })
      SET u.penName = $penName,
          u.bio = $bio,
          u.favoriteGenre = $favoriteGenre,
          u.updatedAt = $updatedAt
      RETURN u
      LIMIT 1
      `,
      {
        id: userId,
        penName: cleanPenName,
        bio: cleanBio,
        favoriteGenre: cleanGenre,
        updatedAt: Date.now(),
      },
      'WRITE'
    );

    if (!records.length || !records[0]?.u) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy tài khoản người dùng.',
      });
    }

    const updatedUser = records[0].u;
    const token = jwt.sign(
      {
        id: updatedUser.id,
        email: updatedUser.email,
        penName: updatedUser.penName,
      },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );

    return res.json({
      success: true,
      message: 'Đã cập nhật hồ sơ tác giả thành công!',
      data: {
        user: serializeUser(updatedUser),
        token,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Đổi mật khẩu tài khoản (yêu cầu xác nhận mật khẩu cũ & mật khẩu mới >= 8 ký tự có chữ và số)
 */
async function changePassword(req, res, next) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Vui lòng đăng nhập để đổi mật khẩu.',
      });
    }

    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập mật khẩu hiện tại.',
      });
    }

    if (!isValidStrongPassword(newPassword)) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu mới phải có ít nhất 8 ký tự, bao gồm cả chữ cái và chữ số.',
      });
    }

    if (newPassword === currentPassword) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu mới phải khác mật khẩu hiện tại.',
      });
    }

    const records = await runQuery(
      `
      MATCH (u:User { id: $id })
      RETURN u
      LIMIT 1
      `,
      { id: userId },
      'READ'
    );

    if (!records.length || !records[0]?.u) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy tài khoản người dùng.',
      });
    }

    const user = records[0].u;
    const isMatch = await bcrypt.compare(currentPassword, user.passwordHash || '');
    if (!isMatch) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu hiện tại không chính xác.',
      });
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    await runQuery(
      `
      MATCH (u:User { id: $id })
      SET u.passwordHash = $passwordHash,
          u.updatedAt = $updatedAt
      `,
      {
        id: userId,
        passwordHash: newHash,
        updatedAt: Date.now(),
      },
      'WRITE'
    );

    return res.json({
      success: true,
      message: 'Đổi mật khẩu thành công!',
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  register,
  login,
  getMe,
  updateProfile,
  changePassword,
};
