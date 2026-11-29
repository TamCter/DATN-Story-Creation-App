const crypto = require('crypto');
const { runQuery } = require('../config/neo4j');

/**
 * Lấy danh sách Project thuộc về User hiện tại
 */
async function getAllProjects(req, res, next) {
  try {
    // Chỉ sử dụng req.user?.id từ Token xác thực, không dùng query hay body
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: 'Vui lòng đăng nhập để xem dự án.' });
    }

    const query = `
      MATCH (u:User { id: $userId })-[:OWNS]->(p:Project)
      OPTIONAL MATCH (n:StoryNode)-[:BELONGS_TO]->(p)
      WITH p, count(DISTINCT n) AS nodeCount
      OPTIONAL MATCH (c:Chapter)-[:BELONGS_TO]->(p)
      WITH p, nodeCount, count(DISTINCT c) AS chapterCount
      OPTIONAL MATCH (n1:StoryNode)-[:BELONGS_TO]->(p)
      OPTIONAL MATCH (n1)-[r:RELATES_TO]->(n2:StoryNode)
      WITH p, nodeCount, chapterCount, count(DISTINCT r) AS linkCount
      RETURN p,
             nodeCount,
             linkCount,
             chapterCount
      ORDER BY p.createdAt DESC
    `;

    const records = await runQuery(query, { userId }, 'READ');
    const projects = records.map((row) => ({
      ...row.p,
      nodeCount: row.nodeCount || 0,
      linkCount: row.linkCount || 0,
      chapterCount: row.chapterCount || 0,
    }));

    return res.json({ success: true, count: projects.length, data: projects });
  } catch (error) {
    next(error);
  }
}

/**
 * Lấy thông tin chi tiết một Project theo ID (kiểm tra quyền sở hữu)
 */
async function getProjectById(req, res, next) {
  const { id } = req.params;
  const userId = req.user?.id;

  try {
    const query = `
      MATCH (p:Project { id: $id })
      OPTIONAL MATCH (owner:User)-[:OWNS]->(p)
      OPTIONAL MATCH (n:StoryNode)-[:BELONGS_TO]->(p)
      WITH p, owner, count(DISTINCT n) AS nodeCount
      OPTIONAL MATCH (c:Chapter)-[:BELONGS_TO]->(p)
      WITH p, owner, nodeCount, count(DISTINCT c) AS chapterCount
      OPTIONAL MATCH (n1:StoryNode)-[:BELONGS_TO]->(p)
      OPTIONAL MATCH (n1)-[r:RELATES_TO]->(n2:StoryNode)
      WITH p, owner, nodeCount, chapterCount, count(DISTINCT r) AS linkCount
      RETURN p,
             owner.id AS ownerId,
             nodeCount,
             linkCount,
             chapterCount
    `;

    const records = await runQuery(query, { id }, 'READ');
    if (!records.length || !records[0].p) {
      return res.status(404).json({ success: false, message: `Không tìm thấy dự án với ID: ${id}` });
    }

    const row = records[0];
    // Nếu dự án có chủ sở hữu và không khớp với user đang gọi, từ chối quyền truy cập
    if (row.ownerId && row.ownerId !== userId) {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền truy cập dự án này' });
    }

    const project = {
      ...row.p,
      nodeCount: row.nodeCount || 0,
      linkCount: row.linkCount || 0,
      chapterCount: row.chapterCount || 0,
    };

    return res.json({ success: true, data: project });
  } catch (error) {
    next(error);
  }
}

/**
 * Tạo một Project mới và gắn quyền sở hữu cho User hiện tại
 */
async function createProject(req, res, next) {
  const { id, title, genre, number, desc } = req.body || {};
  // Chỉ lấy userId từ Token xác thực
  const userId = req.user?.id;

  if (!userId) {
    return res.status(401).json({ success: false, message: 'Yêu cầu đăng nhập để tạo dự án.' });
  }

  if (!title || typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ success: false, message: 'Tiêu đề dự án (title) là bắt buộc' });
  }

  // Kiểm tra node User có tồn tại trong Neo4j không
  const userCheck = await runQuery('MATCH (u:User { id: $userId }) RETURN u.id AS id', { userId }, 'READ');
  if (!userCheck.length) {
    return res.status(404).json({ success: false, message: 'Không tìm thấy thông tin tác giả trong hệ thống.' });
  }

  const projectId = id || `project-${crypto.randomUUID().slice(0, 8)}`;
  const now = Date.now();

  try {
    const query = `
      MATCH (u:User { id: $userId })
      CREATE (u)-[:OWNS]->(p:Project {
        id: $id,
        title: $title,
        genre: $genre,
        number: $number,
        desc: $desc,
        userId: $userId,
        createdAt: $createdAt,
        updatedAt: $updatedAt
      })
      RETURN p
    `;

    const params = {
      id: projectId,
      userId,
      title: title.trim(),
      genre: genre !== undefined && genre !== null ? String(genre).trim() : 'Chưa phân loại',
      number: number !== undefined && number !== null ? String(number).trim() : '№ 01',
      desc: desc !== undefined && desc !== null ? String(desc).trim() : '',
      createdAt: now,
      updatedAt: now,
    };

    const records = await runQuery(query, params, 'WRITE');

    if (!records.length || !records[0]?.p) {
      return res.status(500).json({ success: false, message: 'Không thể tạo dự án' });
    }

    return res.status(201).json({
      success: true,
      message: 'Tạo dự án thành công',
      data: records[0].p,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Cập nhật thông tin Project (yêu cầu quyền sở hữu)
 */
async function updateProject(req, res, next) {
  const { id } = req.params;
  const { title, genre, number, desc } = req.body || {};
  const userId = req.user?.id;

  if (!userId) {
    return res.status(401).json({ success: false, message: 'Yêu cầu đăng nhập để cập nhật dự án.' });
  }

  try {
    const query = `
      MATCH (u:User { id: $userId })-[:OWNS]->(p:Project { id: $id })
      SET p.title = coalesce($title, p.title),
          p.genre = coalesce($genre, p.genre),
          p.number = coalesce($number, p.number),
          p.desc = coalesce($desc, p.desc),
          p.updatedAt = $updatedAt
      RETURN p
    `;

    // Truyền rõ ràng null nếu thuộc tính bị bỏ qua để tránh lỗi tham số Neo4j
    const params = {
      id,
      userId,
      title: title !== undefined ? title : null,
      genre: genre !== undefined ? genre : null,
      number: number !== undefined ? number : null,
      desc: desc !== undefined ? desc : null,
      updatedAt: Date.now(),
    };

    const records = await runQuery(query, params, 'WRITE');

    if (!records.length || !records[0]?.p) {
      return res.status(404).json({
        success: false,
        message: `Không tìm thấy dự án hoặc bạn không có quyền cập nhật dự án ID: ${id}`,
      });
    }

    return res.json({
      success: true,
      message: 'Cập nhật dự án thành công',
      data: records[0].p,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Xóa một Project và toàn bộ StoryNode, Chapter liên quan (yêu cầu quyền sở hữu)
 */
async function deleteProject(req, res, next) {
  const { id } = req.params;
  const userId = req.user?.id;

  if (!userId) {
    return res.status(401).json({ success: false, message: 'Yêu cầu đăng nhập để xóa dự án.' });
  }

  try {
    // Chỉ cho phép xóa dự án thuộc quyền sở hữu của user đã đăng nhập
    const sessionKey = `${userId}::${id}`;
    const query = `
      MATCH (u:User { id: $userId })-[:OWNS]->(p:Project { id: $id })
      OPTIONAL MATCH (n:StoryNode)-[:BELONGS_TO]->(p)
      OPTIONAL MATCH (c:Chapter)-[:BELONGS_TO]->(p)
      OPTIONAL MATCH (o:ProjectOutline)-[:BELONGS_TO]->(p)
      OPTIONAL MATCH (cs:AIChatSession)
      WHERE cs.sessionKey = $sessionKey
         OR (cs.projectId = $id AND cs.userId = $userId)
      DETACH DELETE n, c, o, cs, p
      RETURN count(p) AS deleted
    `;

    const records = await runQuery(query, { id, userId, sessionKey }, 'WRITE');
    if (!records[0] || records[0].deleted === 0) {
      return res.status(404).json({
        success: false,
        message: `Không tìm thấy dự án hoặc bạn không có quyền xóa dự án ID: ${id}`,
      });
    }

    return res.json({
      success: true,
      message: `Đã xóa thành công dự án ${id} và toàn bộ dữ liệu đồ thị liên kết`,
    });
  } catch (error) {
    next(error);
  }
}

const MAX_OUTLINE_JSON_BYTES = 512 * 1024; // 512 KB

/**
 * Lấy Dàn ý (ProjectOutline) của một Project
 */
async function getProjectOutline(req, res, next) {
  const { projectId } = req.params;
  const userId = req.user?.id;

  if (!userId) {
    return res.status(401).json({ success: false, message: 'Vui lòng đăng nhập để xem dàn ý.' });
  }

  try {
    const query = `
      MATCH (p:Project { id: $projectId })
      OPTIONAL MATCH (owner:User)-[:OWNS]->(p)
      OPTIONAL MATCH (o:ProjectOutline)-[:BELONGS_TO]->(p)
      RETURN p.id AS projectId,
             owner.id AS ownerId,
             o.data AS data,
             o.updatedAt AS updatedAt
      LIMIT 1
    `;
    const records = await runQuery(query, { projectId }, 'READ');
    if (!records.length || !records[0]?.projectId) {
      return res.status(404).json({ success: false, message: `Không tìm thấy dự án với ID: ${projectId}` });
    }
    const row = records[0];
    if (row.ownerId && row.ownerId !== userId) {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền truy cập dự án này' });
    }

    let parsedOutline = null;
    if (typeof row.data === 'string' && row.data.trim()) {
      try {
        const parsed = JSON.parse(row.data);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          parsedOutline = {
            ...parsed,
            ...(typeof row.updatedAt === 'number' ? { updatedAt: row.updatedAt } : {}),
          };
        }
      } catch {
        parsedOutline = null;
      }
    }

    return res.json({
      success: true,
      data: parsedOutline,
      updatedAt: typeof row.updatedAt === 'number' ? row.updatedAt : null,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Lưu / cập nhật Dàn ý (ProjectOutline) của một Project vào Neo4j
 */
async function saveProjectOutline(req, res, next) {
  const { projectId } = req.params;
  const userId = req.user?.id;
  const rawOutline = req.body?.outline;

  if (!userId) {
    return res.status(401).json({ success: false, message: 'Yêu cầu đăng nhập để lưu dàn ý.' });
  }
  if (!rawOutline || typeof rawOutline !== 'object' || Array.isArray(rawOutline)) {
    return res.status(400).json({ success: false, message: 'Dữ liệu dàn ý (outline) không hợp lệ.' });
  }

  let serialized;
  try {
    serialized = JSON.stringify(rawOutline);
  } catch {
    return res.status(400).json({ success: false, message: 'Không thể tuần tự hóa dữ liệu dàn ý.' });
  }

  if (Buffer.byteLength(serialized, 'utf8') > MAX_OUTLINE_JSON_BYTES) {
    return res.status(413).json({
      success: false,
      message: 'Dữ liệu dàn ý vượt quá giới hạn dung lượng cho phép (512 KB).',
    });
  }

  try {
    const serverUpdatedAt = Date.now();
    const clientRev =
      typeof rawOutline.localRev === 'number' && Number.isInteger(rawOutline.localRev) && rawOutline.localRev >= 0
        ? rawOutline.localRev
        : null;

    const query = `
      MATCH (u:User { id: $userId })-[:OWNS]->(p:Project { id: $projectId })
      MERGE (o:ProjectOutline { projectId: $projectId })
      MERGE (o)-[:BELONGS_TO]->(p)
      SET o.data = $data,
          o.updatedAt = $updatedAt,
          o.clientRev = coalesce($clientRev, o.clientRev)
      RETURN o.updatedAt AS updatedAt, o.clientRev AS clientRev
    `;
    const records = await runQuery(
      query,
      { userId, projectId, data: serialized, updatedAt: serverUpdatedAt, clientRev },
      'WRITE'
    );

    if (!records.length) {
      return res.status(404).json({
        success: false,
        message: `Không tìm thấy dự án hoặc bạn không có quyền lưu dàn ý cho dự án ID: ${projectId}`,
      });
    }

    return res.json({
      success: true,
      message: 'Đã lưu dàn ý vào cơ sở dữ liệu.',
      data: {
        updatedAt: records[0].updatedAt,
        ackedRev: clientRev,
      },
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  getAllProjects,
  getProjectById,
  createProject,
  updateProject,
  deleteProject,
  getProjectOutline,
  saveProjectOutline,
};
