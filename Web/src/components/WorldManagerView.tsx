import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Edit3,
  Link2,
  List,
  Loader2,
  Network,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { webApi } from '../services/api';
import type {
  AuthUser,
  StoryChapter,
  StoryLink,
  StoryNode,
  StoryNodeType,
  StoryProject,
} from '../types/story';

interface WorldManagerViewProps {
  user: AuthUser | null;
  project: StoryProject | null;
  chapters: StoryChapter[];
  nodes: StoryNode[];
  links: StoryLink[];
  onRefreshGraph: () => Promise<void>;
  onOpenAuth: () => void;
  onNotify: (msg: string) => void;
}

const NODE_TYPE_LABELS: Record<StoryNodeType, string> = {
  character: 'Nhân vật',
  faction: 'Tổ chức',
  location: 'Địa điểm',
  item: 'Vật phẩm',
  event: 'Sự kiện',
};

const NODE_TYPE_COLORS: Record<StoryNodeType, string> = {
  character: '#e5a93c',
  item: '#42b883',
  faction: '#d95a38',
  event: '#5b8ec2',
  location: '#9f70cf',
};

const CHAPTER_HIDDEN_CATEGORIES = new Set([
  'ORIGIN',
  'BIRTHPLACE',
  'LEADER_OF',
  'HEADQUARTERS',
  'RULER_OF',
  'SUB_FACTION_OF',
]);

interface NodeFormState {
  type: StoryNodeType;
  name: string;
  role: string;
  desc: string;
  status: string;
  gender: string;
  dob: string;
  age: string;
  birthplace: string;
  weapon: string;
  personality: string;
  rarity: string;
  origin: string;
  element: string;
  holderOrLocation: string;
  region: string;
  climate: string;
  terrain: string;
  dangerLevel: string;
  ruler: string;
  subType: string;
  alignment: string;
  leader: string;
  seniorMembers: string;
  members: string;
  subFactions: string;
  headquarters: string;
  motto: string;
  chapter: string;
  time: string;
  location: string;
  eventType: string;
  importance: string;
  charactersInvolved: string;
  cause: string;
  outcome: string;
}

const EMPTY_FORM: NodeFormState = {
  type: 'character',
  name: '',
  role: '',
  desc: '',
  status: '',
  gender: '',
  dob: '',
  age: '',
  birthplace: '',
  weapon: '',
  personality: '',
  rarity: '',
  origin: '',
  element: '',
  holderOrLocation: '',
  region: '',
  climate: '',
  terrain: '',
  dangerLevel: '',
  ruler: '',
  subType: '',
  alignment: '',
  leader: '',
  seniorMembers: '',
  members: '',
  subFactions: '',
  headquarters: '',
  motto: '',
  chapter: '',
  time: '',
  location: '',
  eventType: '',
  importance: '',
  charactersInvolved: '',
  cause: '',
  outcome: '',
};

function formatArrayOrText(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) return parsed.join(', ');
  } catch {
    // plain text
  }
  return trimmed;
}

export const WorldManagerView: React.FC<WorldManagerViewProps> = ({
  user,
  project,
  chapters,
  nodes,
  links,
  onRefreshGraph,
  onOpenAuth,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'graph' | 'nodes' | 'links'>('graph');
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<StoryNodeType | 'all'>('all');
  const [chapterFilter, setChapterFilter] = useState<string>('all');

  // Graph Canvas interactive state
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const dragRef = useRef<{
    mode: 'node' | 'pan';
    nodeId?: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  // Node CRUD Modal state
  const [nodeModalOpen, setNodeModalOpen] = useState(false);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [form, setForm] = useState<NodeFormState>(EMPTY_FORM);
  const [savingNode, setSavingNode] = useState(false);

  // Link creation state
  const [linkSource, setLinkSource] = useState('');
  const [linkTarget, setLinkTarget] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [linkType, setLinkType] = useState<'solid' | 'dashed'>('solid');
  const [linkTone, setLinkTone] = useState('loyalty');
  const [creatingLink, setCreatingLink] = useState(false);

  // Initialize / sync node coordinates for Graph Canvas
  useEffect(() => {
    setPositions((prev) => {
      const next: Record<string, { x: number; y: number }> = {};
      nodes.forEach((n, idx) => {
        if (prev[n.id]) {
          next[n.id] = prev[n.id];
        } else if (typeof n.x === 'number' && typeof n.y === 'number' && Number.isFinite(n.x) && Number.isFinite(n.y)) {
          next[n.id] = { x: n.x, y: n.y };
        } else {
          const cols = Math.max(3, Math.ceil(Math.sqrt(nodes.length)));
          const row = Math.floor(idx / cols);
          const col = idx % cols;
          next[n.id] = { x: 140 + col * 200, y: 110 + row * 145 };
        }
      });
      return next;
    });
  }, [nodes]);

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  // Filtered nodes & links for Graph Canvas (supporting chapter filter)
  const visibleGraphNodes = useMemo(() => {
    if (chapterFilter === 'all') return nodes;
    const chEvents = nodes.filter(
      (n) => n.type === 'event' && (n.chapter === chapterFilter)
    );
    const ids = new Set<string>(chEvents.map((e) => e.id));
    links.forEach((l) => {
      if (ids.has(l.source)) ids.add(l.target);
      if (ids.has(l.target)) ids.add(l.source);
    });
    return nodes.filter((n) => ids.has(n.id));
  }, [chapterFilter, links, nodes]);

  const visibleGraphLinks = useMemo(() => {
    const visibleIds = new Set(visibleGraphNodes.map((n) => n.id));
    return links.filter((l) => {
      if (!visibleIds.has(l.source) || !visibleIds.has(l.target)) return false;
      if (chapterFilter !== 'all' && l.category && CHAPTER_HIDDEN_CATEGORIES.has(l.category)) {
        return false;
      }
      return true;
    });
  }, [chapterFilter, links, visibleGraphNodes]);

  const filteredListNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return nodes.filter((n) => {
      if (typeFilter !== 'all' && n.type !== typeFilter) return false;
      if (!q) return true;
      return (
        n.name.toLowerCase().includes(q) ||
        (n.role || '').toLowerCase().includes(q) ||
        (n.desc || '').toLowerCase().includes(q)
      );
    });
  }, [nodes, searchQuery, typeFilter]);

  const filteredLinks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return links.filter((l) => {
      if (!q) return true;
      const srcName = nodeById.get(l.source)?.name || l.source;
      const tgtName = nodeById.get(l.target)?.name || l.target;
      return (
        srcName.toLowerCase().includes(q) ||
        tgtName.toLowerCase().includes(q) ||
        (l.label || '').toLowerCase().includes(q)
      );
    });
  }, [links, nodeById, searchQuery]);

  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) || null : null;

  const openCreateNodeModal = (defaultType: StoryNodeType = 'character') => {
    if (!user || !project || project.isLocalOnly) {
      onOpenAuth();
      return;
    }
    setEditingNodeId(null);
    setForm({ ...EMPTY_FORM, type: defaultType });
    setNodeModalOpen(true);
  };

  const openEditNodeModal = (node: StoryNode) => {
    if (!user || !project || project.isLocalOnly) {
      onOpenAuth();
      return;
    }
    setEditingNodeId(node.id);
    setForm({
      ...EMPTY_FORM,
      type: node.type,
      name: node.name || '',
      role: node.role || '',
      desc: node.desc || '',
      status: node.status || '',
      gender: node.gender || '',
      dob: node.dob || '',
      age: node.age || '',
      birthplace: node.birthplace || '',
      weapon: formatArrayOrText(node.weapon),
      personality: node.personality || '',
      rarity: node.rarity || '',
      origin: node.origin || '',
      element: node.element || '',
      holderOrLocation: node.holderOrLocation || '',
      region: node.region || '',
      climate: node.climate || '',
      terrain: node.terrain || '',
      dangerLevel: node.dangerLevel || '',
      ruler: node.ruler || '',
      subType: node.subType || '',
      alignment: node.alignment || '',
      leader: node.leader || '',
      seniorMembers: formatArrayOrText(node.seniorMembers),
      members: formatArrayOrText(node.members),
      subFactions: formatArrayOrText(node.subFactions),
      headquarters: node.headquarters || '',
      motto: node.motto || '',
      chapter: node.chapter || '',
      time: node.time || '',
      location: node.location || '',
      eventType: node.eventType || '',
      importance: node.importance || '',
      charactersInvolved: formatArrayOrText(node.charactersInvolved),
      cause: node.cause || '',
      outcome: node.outcome || '',
    });
    setNodeModalOpen(true);
  };

  const handleSaveNode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !project || project.isLocalOnly || savingNode) return;
    if (!form.name.trim()) {
      onNotify('Vui lòng nhập tên thực thể.');
      return;
    }

    setSavingNode(true);
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        type: form.type,
        role: form.role.trim(),
        desc: form.desc.trim(),
        status: form.status.trim(),
      };

      if (form.type === 'character') {
        payload.gender = form.gender.trim();
        payload.dob = form.dob.trim();
        payload.age = form.age.trim();
        payload.birthplace = form.birthplace.trim();
        payload.weapon = form.weapon.trim();
        payload.personality = form.personality.trim();
      } else if (form.type === 'item') {
        payload.rarity = form.rarity.trim();
        payload.origin = form.origin.trim();
        payload.element = form.element.trim();
        payload.holderOrLocation = form.holderOrLocation.trim();
      } else if (form.type === 'location') {
        payload.region = form.region.trim();
        payload.climate = form.climate.trim();
        payload.terrain = form.terrain.trim();
        payload.dangerLevel = form.dangerLevel.trim();
        payload.ruler = form.ruler.trim();
      } else if (form.type === 'faction') {
        payload.subType = form.subType.trim();
        payload.alignment = form.alignment.trim();
        payload.leader = form.leader.trim();
        payload.seniorMembers = form.seniorMembers.trim();
        payload.members = form.members.trim();
        payload.subFactions = form.subFactions.trim();
        payload.headquarters = form.headquarters.trim();
        payload.motto = form.motto.trim();
      } else if (form.type === 'event') {
        payload.chapter = form.chapter.trim();
        payload.time = form.time.trim();
        payload.location = form.location.trim();
        payload.eventType = form.eventType.trim();
        payload.importance = form.importance.trim();
        payload.charactersInvolved = form.charactersInvolved.trim();
        payload.cause = form.cause.trim();
        payload.outcome = form.outcome.trim();
      }

      if (editingNodeId) {
        await webApi.updateNode(editingNodeId, payload);
        onNotify(`Đã cập nhật "${form.name.trim()}".`);
      } else {
        await webApi.createNode(project.id, payload);
        onNotify(`Đã tạo thực thể "${form.name.trim()}".`);
      }
      setNodeModalOpen(false);
      await onRefreshGraph();
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Không thể lưu thực thể.');
    } finally {
      setSavingNode(false);
    }
  };

  const handleDeleteNode = async (node: StoryNode) => {
    if (!user || !project || project.isLocalOnly) return;
    if (!window.confirm(`Xóa thực thể "${node.name}" và các liên kết gắn với nó?`)) return;
    try {
      await webApi.deleteNode(node.id);
      if (selectedNodeId === node.id) setSelectedNodeId(null);
      await onRefreshGraph();
      onNotify(`Đã xóa "${node.name}".`);
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa thực thể.');
    }
  };

  const handleCreateLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !project || project.isLocalOnly || creatingLink) return;
    if (!linkSource || !linkTarget || linkSource === linkTarget) {
      onNotify('Hãy chọn 2 thực thể nguồn và đích khác nhau.');
      return;
    }
    if (!linkLabel.trim()) {
      onNotify('Vui lòng nhập nhãn mối quan hệ.');
      return;
    }
    setCreatingLink(true);
    try {
      await webApi.createLink({
        source: linkSource,
        target: linkTarget,
        label: linkLabel.trim(),
        type: linkType,
        tone: linkTone,
        category: 'RELATED',
      });
      setLinkLabel('');
      await onRefreshGraph();
      onNotify('Đã tạo mối quan hệ mới.');
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Không thể tạo liên kết.');
    } finally {
      setCreatingLink(false);
    }
  };

  const handleDeleteLink = async (linkId: string) => {
    if (!user || !project || project.isLocalOnly) return;
    if (!window.confirm('Xóa mối quan hệ này?')) return;
    try {
      await webApi.deleteLink(linkId);
      await onRefreshGraph();
      onNotify('Đã xóa liên kết.');
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa liên kết.');
    }
  };

  // Pointer handlers for SVG Graph drag & pan
  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) drag.moved = true;

    if (drag.mode === 'pan') {
      setPan({ x: drag.origX + dx, y: drag.origY + dy });
    } else if (drag.mode === 'node' && drag.nodeId) {
      const nx = Math.round(drag.origX + dx / zoom);
      const ny = Math.round(drag.origY + dy / zoom);
      setPositions((prev) => ({ ...prev, [drag.nodeId!]: { x: nx, y: ny } }));
    }
  };

  const handleSvgPointerUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.mode === 'node' && drag.nodeId && drag.moved && user && project && !project.isLocalOnly) {
      const finalPos = positions[drag.nodeId];
      if (finalPos) {
        void webApi.updateNode(drag.nodeId, { x: finalPos.x, y: finalPos.y }).catch(() => {});
      }
    }
  };

  if (!user || !project || project.isLocalOnly) {
    return (
      <div className="editor-scroll-area">
        <div className="card" style={{ margin: 'auto', maxWidth: 420, textAlign: 'center', padding: 28 }}>
          <Network size={28} color="var(--accent)" style={{ marginBottom: 10 }} />
          <h3 style={{ margin: '0 0 8px' }}>Quản lý Thế giới & Đồ thị</h3>
          <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 16 }}>
            Hãy đăng nhập để quản lý Nhân vật, Tổ chức, Địa điểm, Vật phẩm, Sự kiện, Liên kết và Đồ thị đồng bộ trực tiếp với Mobile App.
          </p>
          <button type="button" className="primary-btn" onClick={onOpenAuth}>
            Đăng nhập / Đăng ký
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="world-manager-root">
      {/* Sub-navigation bar */}
      <div className="world-manager-toolbar">
        <div className="mode-switcher">
          <button
            type="button"
            className={`mode-btn ${subTab === 'graph' ? 'active' : ''}`}
            onClick={() => setSubTab('graph')}
          >
            <Network size={13} /> Đồ thị ({visibleGraphNodes.length})
          </button>
          <button
            type="button"
            className={`mode-btn ${subTab === 'nodes' ? 'active' : ''}`}
            onClick={() => setSubTab('nodes')}
          >
            <List size={13} /> Thực thể ({nodes.length})
          </button>
          <button
            type="button"
            className={`mode-btn ${subTab === 'links' ? 'active' : ''}`}
            onClick={() => setSubTab('links')}
          >
            <Link2 size={13} /> Liên kết ({links.length})
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {subTab === 'graph' && (
            <>
              <select
                className="select-input"
                style={{ width: 170, height: 32, fontSize: 12.5 }}
                value={chapterFilter}
                onChange={(e) => setChapterFilter(e.target.value)}
              >
                <option value="all">Toàn bộ đồ thị</option>
                {chapters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title || `Chương ${c.chapterNumber}`}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="icon-btn bordered"
                onClick={() => setZoom((z) => Math.min(2, +(z + 0.15).toFixed(2)))}
                title="Phóng to"
              >
                <ZoomIn size={14} />
              </button>
              <button
                type="button"
                className="icon-btn bordered"
                onClick={() => setZoom((z) => Math.max(0.45, +(z - 0.15).toFixed(2)))}
                title="Thu nhỏ"
              >
                <ZoomOut size={14} />
              </button>
              <button
                type="button"
                className="icon-btn bordered"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                title="Đặt lại góc nhìn"
              >
                <RotateCcw size={13} />
              </button>
            </>
          )}

          <button type="button" className="primary-btn" onClick={() => openCreateNodeModal()}>
            <Plus size={14} /> Tạo Node mới
          </button>
        </div>
      </div>

      {/* SUB-TAB 1: INTERACTIVE GRAPH CANVAS */}
      {subTab === 'graph' && (
        <div className="graph-canvas-wrap">
          <svg
            className="graph-svg"
            onPointerDown={(e) => {
              if (e.target === e.currentTarget) {
                setSelectedNodeId(null);
                dragRef.current = {
                  mode: 'pan',
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: pan.x,
                  origY: pan.y,
                  moved: false,
                };
              }
            }}
            onPointerMove={handleSvgPointerMove}
            onPointerUp={handleSvgPointerUp}
            onPointerLeave={handleSvgPointerUp}
            onWheel={(e) => {
              const delta = e.deltaY < 0 ? 0.08 : -0.08;
              setZoom((z) => Math.max(0.45, Math.min(2, +(z + delta).toFixed(2))));
            }}
          >
            <defs>
              <marker
                id="web-graph-arrow"
                markerWidth="8"
                markerHeight="8"
                refX="18"
                refY="4"
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7 Z" fill="rgba(229,169,60,0.65)" />
              </marker>
            </defs>

            <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
              {visibleGraphLinks.map((link) => {
                const p1 = positions[link.source];
                const p2 = positions[link.target];
                if (!p1 || !p2) return null;
                const mx = (p1.x + p2.x) / 2;
                const my = (p1.y + p2.y) / 2;
                return (
                  <g key={link.id}>
                    <line
                      x1={p1.x}
                      y1={p1.y}
                      x2={p2.x}
                      y2={p2.y}
                      stroke="rgba(229, 169, 60, 0.42)"
                      strokeWidth={1.6}
                      strokeDasharray={link.type === 'dashed' ? '5 4' : undefined}
                      markerEnd="url(#web-graph-arrow)"
                    />
                    {link.label && (
                      <text
                        x={mx}
                        y={my - 5}
                        textAnchor="middle"
                        fill="var(--text-secondary)"
                        fontSize="10.5"
                      >
                        {link.label}
                      </text>
                    )}
                  </g>
                );
              })}

              {visibleGraphNodes.map((node) => {
                const pos = positions[node.id] || { x: 140, y: 120 };
                const color = NODE_TYPE_COLORS[node.type] || '#e5a93c';
                const isSelected = node.id === selectedNodeId;
                return (
                  <g
                    key={node.id}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    style={{ cursor: 'grab' }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelectedNodeId(node.id);
                      dragRef.current = {
                        mode: 'node',
                        nodeId: node.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: pos.x,
                        origY: pos.y,
                        moved: false,
                      };
                    }}
                  >
                    {isSelected && (
                      <circle r={26} fill="none" stroke={color} strokeWidth={2} opacity={0.65} />
                    )}
                    <circle
                      r={20}
                      fill="var(--bg-paper)"
                      stroke={color}
                      strokeWidth={isSelected ? 3 : 2}
                    />
                    <text
                      y={4}
                      textAnchor="middle"
                      fill={color}
                      fontSize="12"
                      fontWeight="700"
                    >
                      {node.name.slice(0, 2).toUpperCase()}
                    </text>
                    <text
                      y={35}
                      textAnchor="middle"
                      fill="var(--text-primary)"
                      fontSize="12"
                      fontWeight="600"
                    >
                      {node.name.length > 22 ? `${node.name.slice(0, 20)}…` : node.name}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>

          {/* Legend */}
          <div className="graph-legend">
            {(Object.keys(NODE_TYPE_LABELS) as StoryNodeType[]).map((t) => (
              <span key={t} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    background: NODE_TYPE_COLORS[t],
                    display: 'inline-block',
                  }}
                />
                {NODE_TYPE_LABELS[t]}
              </span>
            ))}
          </div>

          {/* Floating Selected Node Preview */}
          {selectedNode && (
            <div className="graph-floating-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <strong style={{ fontSize: 14.5 }}>{selectedNode.name}</strong>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ height: 24, padding: '0 4px' }}
                  onClick={() => setSelectedNodeId(null)}
                >
                  <X size={14} />
                </button>
              </div>
              <div style={{ marginTop: 4, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <span className="node-pill" style={{ color: NODE_TYPE_COLORS[selectedNode.type] }}>
                  {NODE_TYPE_LABELS[selectedNode.type]}
                </span>
                {selectedNode.role && (
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{selectedNode.role}</span>
                )}
              </div>
              {selectedNode.desc && (
                <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', margin: '8px 0', lineHeight: 1.5 }}>
                  {selectedNode.desc}
                </p>
              )}
              <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                <button
                  type="button"
                  className="icon-btn bordered"
                  style={{ flex: 1, justifyContent: 'center' }}
                  onClick={() => openEditNodeModal(selectedNode)}
                >
                  <Edit3 size={13} /> Sửa
                </button>
                <button
                  type="button"
                  className="icon-btn bordered"
                  style={{ color: 'var(--danger)' }}
                  onClick={() => void handleDeleteNode(selectedNode)}
                >
                  <Trash2 size={13} /> Xóa
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: NODES MANAGER */}
      {subTab === 'nodes' && (
        <div className="editor-scroll-area">
          <div className="outline-container">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <div style={{ position: 'relative', flex: 1, minWidth: 220 }}>
                <Search
                  size={14}
                  style={{ position: 'absolute', left: 10, top: 11, color: 'var(--text-muted)' }}
                />
                <input
                  className="text-input"
                  style={{ paddingLeft: 30 }}
                  placeholder="Tìm kiếm thực thể..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <div className="chip-row">
                {(['all', 'character', 'faction', 'location', 'item', 'event'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className="chip-btn"
                    style={
                      typeFilter === t
                        ? { borderColor: 'var(--accent)', color: 'var(--accent)', background: 'var(--accent-soft)' }
                        : undefined
                    }
                    onClick={() => setTypeFilter(t)}
                  >
                    {t === 'all' ? 'Tất cả' : NODE_TYPE_LABELS[t]}
                  </button>
                ))}
              </div>
            </div>

            <div className="world-cards-grid">
              {filteredListNodes.map((node) => (
                <div key={node.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <strong style={{ fontSize: 14, minWidth: 0, wordBreak: 'break-word' }}>{node.name}</strong>
                    <span className="node-pill" style={{ color: NODE_TYPE_COLORS[node.type] }}>
                      {NODE_TYPE_LABELS[node.type]}
                    </span>
                  </div>
                  {(node.role || node.status) && (
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      {node.role}
                      {node.role && node.status ? ' · ' : ''}
                      {node.status}
                    </div>
                  )}
                  {node.desc && (
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5, flex: 1 }}>
                      {node.desc}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 6, marginTop: 6, paddingTop: 8, borderTop: '1px solid var(--border-subtle)' }}>
                    <button
                      type="button"
                      className="icon-btn bordered"
                      style={{ flex: 1, justifyContent: 'center', height: 28, fontSize: 12 }}
                      onClick={() => openEditNodeModal(node)}
                    >
                      <Edit3 size={12} /> Chỉnh sửa
                    </button>
                    <button
                      type="button"
                      className="icon-btn bordered"
                      style={{ height: 28, color: 'var(--danger)' }}
                      onClick={() => void handleDeleteNode(node)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: LINKS MANAGER */}
      {subTab === 'links' && (
        <div className="editor-scroll-area">
          <div className="outline-container">
            <form className="card" onSubmit={handleCreateLink} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 14, fontWeight: 700 }}>Tạo mối quan hệ mới</div>
              <div className="outline-grid" style={{ marginTop: 0 }}>
                <div className="outline-field">
                  <label className="outline-label">Thực thể nguồn</label>
                  <select
                    className="select-input"
                    value={linkSource}
                    onChange={(e) => setLinkSource(e.target.value)}
                  >
                    <option value="">-- Chọn nguồn --</option>
                    {nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name} ({NODE_TYPE_LABELS[n.type]})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="outline-field">
                  <label className="outline-label">Thực thể đích</label>
                  <select
                    className="select-input"
                    value={linkTarget}
                    onChange={(e) => setLinkTarget(e.target.value)}
                  >
                    <option value="">-- Chọn đích --</option>
                    {nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name} ({NODE_TYPE_LABELS[n.type]})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="outline-field">
                  <label className="outline-label">Nhãn quan hệ</label>
                  <input
                    className="text-input"
                    value={linkLabel}
                    onChange={(e) => setLinkLabel(e.target.value)}
                    placeholder="VD: Đồng minh, Kẻ thù, Huynh đệ..."
                  />
                </div>
                <div className="outline-field">
                  <label className="outline-label">Kiểu đường & Màu sắc</label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <select
                      className="select-input"
                      value={linkType}
                      onChange={(e) => setLinkType(e.target.value as 'solid' | 'dashed')}
                    >
                      <option value="solid">Nét liền</option>
                      <option value="dashed">Nét đứt</option>
                    </select>
                    <select
                      className="select-input"
                      value={linkTone}
                      onChange={(e) => setLinkTone(e.target.value)}
                    >
                      <option value="loyalty">Vàng (Gắn kết)</option>
                      <option value="hostile">Đỏ (Đối địch)</option>
                      <option value="possession">Xanh lá (Sở hữu)</option>
                      <option value="sect">Cam (Tổ chức)</option>
                      <option value="event">Xanh dương (Sự kiện)</option>
                      <option value="location">Tím (Địa điểm)</option>
                    </select>
                  </div>
                </div>
              </div>
              <div>
                <button type="submit" className="primary-btn" disabled={creatingLink}>
                  {creatingLink ? <Loader2 size={14} className="spin" /> : <Plus size={14} />}
                  <span>Thêm liên kết</span>
                </button>
              </div>
            </form>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {filteredLinks.map((l) => {
                const src = nodeById.get(l.source);
                const tgt = nodeById.get(l.target);
                return (
                  <div
                    key={l.id}
                    className="card"
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 13 }}>
                      <strong>{src?.name || l.source}</strong>
                      <span className="brand-badge">→ {l.label || l.category || 'Liên quan'} →</span>
                      <strong>{tgt?.name || l.target}</strong>
                    </div>
                    <button
                      type="button"
                      className="icon-btn bordered"
                      style={{ color: 'var(--danger)', height: 28 }}
                      onClick={() => void handleDeleteLink(l.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* NODE CREATE / EDIT MODAL */}
      {nodeModalOpen && (
        <div className="modal-backdrop" onClick={() => setNodeModalOpen(false)}>
          <div
            className="modal-card"
            style={{ maxWidth: 620, maxHeight: '88vh', overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <strong style={{ fontSize: 16 }}>
                {editingNodeId ? 'Chỉnh sửa thực thể' : 'Tạo thực thể mới'}
              </strong>
              <button type="button" className="icon-btn" onClick={() => setNodeModalOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveNode} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="outline-grid" style={{ marginTop: 0 }}>
                <div className="outline-field">
                  <label className="outline-label">Loại thực thể</label>
                  <select
                    className="select-input"
                    value={form.type}
                    onChange={(e) => setForm((f) => ({ ...f, type: e.target.value as StoryNodeType }))}
                  >
                    {(Object.keys(NODE_TYPE_LABELS) as StoryNodeType[]).map((t) => (
                      <option key={t} value={t}>
                        {NODE_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="outline-field">
                  <label className="outline-label">Tên thực thể *</label>
                  <input
                    className="text-input"
                    required
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  />
                </div>
                <div className="outline-field">
                  <label className="outline-label">Vai trò</label>
                  <input
                    className="text-input"
                    value={form.role}
                    onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}
                  />
                </div>
                <div className="outline-field">
                  <label className="outline-label">Trạng thái</label>
                  <input
                    className="text-input"
                    value={form.status}
                    onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}
                    placeholder="VD: Còn sống / Đang hoạt động"
                  />
                </div>
                <div className="outline-field outline-field-full">
                  <label className="outline-label">Mô tả</label>
                  <textarea
                    className="outline-textarea"
                    rows={3}
                    value={form.desc}
                    onChange={(e) => setForm((f) => ({ ...f, desc: e.target.value }))}
                  />
                </div>

                {form.type === 'character' && (
                  <>
                    <div className="outline-field">
                      <label className="outline-label">Giới tính</label>
                      <input className="text-input" value={form.gender} onChange={(e) => setForm((f) => ({ ...f, gender: e.target.value }))} />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Ngày sinh (DD/MM/YYYY)</label>
                      <input className="text-input" value={form.dob} onChange={(e) => setForm((f) => ({ ...f, dob: e.target.value }))} />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Tuổi</label>
                      <input className="text-input" value={form.age} onChange={(e) => setForm((f) => ({ ...f, age: e.target.value }))} />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Nơi sinh</label>
                      <input className="text-input" value={form.birthplace} onChange={(e) => setForm((f) => ({ ...f, birthplace: e.target.value }))} />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Vật phẩm / Vũ khí (phân tách bằng dấu phẩy)</label>
                      <input className="text-input" value={form.weapon} onChange={(e) => setForm((f) => ({ ...f, weapon: e.target.value }))} />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Tính cách</label>
                      <input className="text-input" value={form.personality} onChange={(e) => setForm((f) => ({ ...f, personality: e.target.value }))} />
                    </div>
                  </>
                )}

                {form.type === 'faction' && (
                  <>
                    <div className="outline-field">
                      <label className="outline-label">Thủ lĩnh / Đại diện</label>
                      <input className="text-input" value={form.leader} onChange={(e) => setForm((f) => ({ ...f, leader: e.target.value }))} />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Trụ sở</label>
                      <input className="text-input" value={form.headquarters} onChange={(e) => setForm((f) => ({ ...f, headquarters: e.target.value }))} />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Thành viên cấp cao</label>
                      <input className="text-input" value={form.seniorMembers} onChange={(e) => setForm((f) => ({ ...f, seniorMembers: e.target.value }))} placeholder="Phân tách bằng dấu phẩy" />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Thành viên</label>
                      <input className="text-input" value={form.members} onChange={(e) => setForm((f) => ({ ...f, members: e.target.value }))} placeholder="Phân tách bằng dấu phẩy" />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Tổ chức trực thuộc</label>
                      <input className="text-input" value={form.subFactions} onChange={(e) => setForm((f) => ({ ...f, subFactions: e.target.value }))} placeholder="Phân tách bằng dấu phẩy" />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Tôn chỉ / Khẩu hiệu</label>
                      <input className="text-input" value={form.motto} onChange={(e) => setForm((f) => ({ ...f, motto: e.target.value }))} />
                    </div>
                  </>
                )}

                {form.type === 'location' && (
                  <>
                    <div className="outline-field">
                      <label className="outline-label">Khu vực</label>
                      <input className="text-input" value={form.region} onChange={(e) => setForm((f) => ({ ...f, region: e.target.value }))} />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Thế lực cai quản</label>
                      <input className="text-input" value={form.ruler} onChange={(e) => setForm((f) => ({ ...f, ruler: e.target.value }))} />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Khí hậu</label>
                      <input className="text-input" value={form.climate} onChange={(e) => setForm((f) => ({ ...f, climate: e.target.value }))} />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Địa hình</label>
                      <input className="text-input" value={form.terrain} onChange={(e) => setForm((f) => ({ ...f, terrain: e.target.value }))} />
                    </div>
                  </>
                )}

                {form.type === 'item' && (
                  <>
                    <div className="outline-field">
                      <label className="outline-label">Độ hiếm</label>
                      <input className="text-input" value={form.rarity} onChange={(e) => setForm((f) => ({ ...f, rarity: e.target.value }))} />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Người nắm giữ</label>
                      <input className="text-input" value={form.holderOrLocation} onChange={(e) => setForm((f) => ({ ...f, holderOrLocation: e.target.value }))} />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Nguồn gốc</label>
                      <input className="text-input" value={form.origin} onChange={(e) => setForm((f) => ({ ...f, origin: e.target.value }))} />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Thuộc tính / Nguyên tố</label>
                      <input className="text-input" value={form.element} onChange={(e) => setForm((f) => ({ ...f, element: e.target.value }))} />
                    </div>
                  </>
                )}

                {form.type === 'event' && (
                  <>
                    <div className="outline-field">
                      <label className="outline-label">Chương</label>
                      <select className="select-input" value={form.chapter} onChange={(e) => setForm((f) => ({ ...f, chapter: e.target.value }))}>
                        <option value="">-- Không gắn chương --</option>
                        {chapters.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.title || `Chương ${c.chapterNumber}`}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Thời gian (DD/MM/YYYY)</label>
                      <input className="text-input" value={form.time} onChange={(e) => setForm((f) => ({ ...f, time: e.target.value }))} />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Địa điểm diễn ra</label>
                      <input className="text-input" value={form.location} onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))} />
                    </div>
                    <div className="outline-field">
                      <label className="outline-label">Nhân vật tham gia</label>
                      <input className="text-input" value={form.charactersInvolved} onChange={(e) => setForm((f) => ({ ...f, charactersInvolved: e.target.value }))} placeholder="Phân tách bằng dấu phẩy" />
                    </div>
                    <div className="outline-field outline-field-full">
                      <label className="outline-label">Kết quả / Hệ quả</label>
                      <input className="text-input" value={form.outcome} onChange={(e) => setForm((f) => ({ ...f, outcome: e.target.value }))} />
                    </div>
                  </>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="icon-btn bordered" onClick={() => setNodeModalOpen(false)}>
                  Hủy
                </button>
                <button type="submit" className="primary-btn" disabled={savingNode}>
                  {savingNode ? 'Đang lưu...' : editingNodeId ? 'Lưu thay đổi' : 'Tạo thực thể'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
