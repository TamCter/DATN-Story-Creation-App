import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Compass,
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
import { generateGraphHtml } from '../utils/generateGraphHtml';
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

const NODE_TYPE_SHAPES: Record<StoryNodeType, string> = {
  character: '●',
  item: '◆',
  faction: '⬢',
  event: '■',
  location: '▲',
};

const LINK_TONE_COLORS: Record<string, string> = {
  loyalty: '#e5a93c',
  hostile: '#e05a47',
  possession: '#42b883',
  sect: '#d95a38',
  event: '#5b8ec2',
  location: '#9f70cf',
};

type LinkCategoryFilter = 'all' | 'characters' | 'factions' | 'items' | 'locations';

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

type ListFieldKey = 'weapon' | 'seniorMembers' | 'members' | 'subFactions' | 'charactersInvolved';

function formatArrayOrText(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      const items = parsed.map((v) => String(v ?? '').trim()).filter(Boolean);
      const hasComma = items.some((item) => item.includes(','));
      return items.join(hasComma ? '; ' : ', ');
    }
  } catch {
    // plain text
  }
  return trimmed;
}

function serializeListField(
  currentValue: string,
  original?: { raw: string; display: string }
): string {
  if (original && currentValue === original.display) {
    return original.raw;
  }
  const trimmed = currentValue.trim();
  if (!trimmed) return '';
  const delimiter = /[\n;]/.test(trimmed) ? /[\n;]+/ : /,+/;
  const items = trimmed
    .split(delimiter)
    .map((s) => s.trim())
    .filter(Boolean);
  if (items.length === 0) return '';
  if (items.length === 1 && !items[0].includes(',')) {
    return items[0];
  }
  return JSON.stringify(items);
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
  const [linkCategory, setLinkCategory] = useState<LinkCategoryFilter>('all');
  const [chapterFilter, setChapterFilter] = useState<string>('all');

  // Lively Force-Directed Graph Iframe state
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const iframeReadyRef = useRef(false);
  const pendingFocusRef = useRef<
    | { kind: 'node'; nodeId: string }
    | { kind: 'relation'; sourceId: string; targetId: string }
    | null
  >(null);

  // Node CRUD Modal state
  const [nodeModalOpen, setNodeModalOpen] = useState(false);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [form, setForm] = useState<NodeFormState>(EMPTY_FORM);
  const [savingNode, setSavingNode] = useState(false);
  const activeProjectIdRef = useRef<string | null>(project?.id || null);
  activeProjectIdRef.current = project?.id || null;
  const modalSessionRef = useRef(0);
  const inFlightNodeSavesRef = useRef<Set<string>>(new Set());
  const originalListFieldsRef = useRef<
    Partial<Record<ListFieldKey, { raw: string; display: string }>>
  >({});

  // Link creation state
  const [linkSource, setLinkSource] = useState('');
  const [linkTarget, setLinkTarget] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [linkType, setLinkType] = useState<'solid' | 'dashed'>('solid');
  const [linkTone, setLinkTone] = useState('loyalty');
  const [creatingLink, setCreatingLink] = useState(false);

  // Reset link endpoints, node modal & chapter filter when switching projects
  useEffect(() => {
    modalSessionRef.current += 1;
    setLinkSource('');
    setLinkTarget('');
    setLinkLabel('');
    setChapterFilter('all');
    setSelectedNodeId(null);
    setNodeModalOpen(false);
    setEditingNodeId(null);
    setSavingNode(false);
    setForm(EMPTY_FORM);
  }, [project?.id]);

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  // Filtered nodes & links for Graph Canvas (supporting chapter filter)
  const visibleGraphNodes = useMemo(() => {
    if (chapterFilter === 'all') return nodes;
    const targetChapter = chapters.find((c) => c.id === chapterFilter);
    const chEvents = nodes.filter(
      (n) =>
        n.type === 'event' &&
        (n.chapter === chapterFilter ||
          (targetChapter &&
            (n.chapter === targetChapter.title ||
              n.chapter === targetChapter.code ||
              n.chapter === `Chương ${targetChapter.chapterNumber}`)))
    );
    const eventIds = new Set<string>(chEvents.map((e) => e.id));
    const ids = new Set<string>(eventIds);
    links.forEach((l) => {
      if (eventIds.has(l.source)) ids.add(l.target);
      if (eventIds.has(l.target)) ids.add(l.source);
    });
    return nodes.filter((n) => ids.has(n.id));
  }, [chapterFilter, chapters, links, nodes]);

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

  // Generate graph HTML once per mount; subsequent updates stream via postMessage
  const initialGraphHtml = useMemo(
    () =>
      generateGraphHtml({
        nodes: visibleGraphNodes,
        edges: visibleGraphLinks,
        selectedNodeId,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const postToGraph = useCallback((payload: Record<string, unknown>) => {
    try {
      iframeRef.current?.contentWindow?.postMessage(JSON.stringify(payload), '*');
    } catch {
      // ignore cross-frame race while mounting
    }
  }, []);

  const syncGraphToIframe = useCallback(() => {
    postToGraph({
      type: 'UPDATE_DATA',
      nodes: visibleGraphNodes,
      edges: visibleGraphLinks,
    });
  }, [postToGraph, visibleGraphLinks, visibleGraphNodes]);

  // Sync updated graph data to iframe whenever nodes/links/chapter filter change
  useEffect(() => {
    if (subTab !== 'graph') {
      iframeReadyRef.current = false;
      return;
    }
    if (iframeReadyRef.current) {
      syncGraphToIframe();
    }
  }, [subTab, syncGraphToIframe]);

  // Sync selection to iframe
  useEffect(() => {
    if (subTab === 'graph' && iframeReadyRef.current) {
      postToGraph({ type: 'SELECT_NODE', nodeId: selectedNodeId });
    }
  }, [postToGraph, selectedNodeId, subTab]);

  // Listen to messages from Graph iframe (READY, NODE_CLICK, CANVAS_CLICK, NODE_DRAG_END)
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current?.contentWindow || event.source !== iframeRef.current.contentWindow) {
        return;
      }
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (!data || !data.type) return;

        if (data.type === 'READY') {
          iframeReadyRef.current = true;
          syncGraphToIframe();
          if (pendingFocusRef.current) {
            const pending = pendingFocusRef.current;
            pendingFocusRef.current = null;
            if (pending.kind === 'node') {
              postToGraph({ type: 'FOCUS_NODE', nodeId: pending.nodeId });
              setSelectedNodeId(pending.nodeId);
            } else {
              postToGraph({
                type: 'FOCUS_RELATION',
                sourceId: pending.sourceId,
                targetId: pending.targetId,
              });
              setSelectedNodeId(pending.sourceId);
            }
          } else if (selectedNodeId) {
            postToGraph({ type: 'SELECT_NODE', nodeId: selectedNodeId });
          }
        } else if (data.type === 'NODE_CLICK') {
          setSelectedNodeId(data.nodeId || null);
        } else if (data.type === 'CANVAS_CLICK') {
          setSelectedNodeId(null);
        } else if (
          data.type === 'NODE_DRAG_END' &&
          data.nodeId &&
          typeof data.x === 'number' &&
          typeof data.y === 'number' &&
          user &&
          project &&
          !project.isLocalOnly
        ) {
          void webApi.updateNode(data.nodeId, { x: data.x, y: data.y }).catch(() => {});
        }
      } catch {
        // ignore non-JSON messages
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [postToGraph, project, selectedNodeId, syncGraphToIframe, user]);

  const handleFocusNodeOnGraph = (nodeId: string) => {
    setChapterFilter('all');
    setSelectedNodeId(nodeId);
    if (subTab === 'graph' && iframeReadyRef.current) {
      postToGraph({ type: 'FOCUS_NODE', nodeId });
    } else {
      pendingFocusRef.current = { kind: 'node', nodeId };
      setSubTab('graph');
    }
  };

  const handleFocusRelationOnGraph = (sourceId: string, targetId: string) => {
    setChapterFilter('all');
    setSelectedNodeId(sourceId);
    if (subTab === 'graph' && iframeReadyRef.current) {
      postToGraph({ type: 'FOCUS_RELATION', sourceId, targetId });
    } else {
      pendingFocusRef.current = { kind: 'relation', sourceId, targetId };
      setSubTab('graph');
    }
  };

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
      const src = nodeById.get(l.source);
      const tgt = nodeById.get(l.target);

      if (linkCategory === 'characters') {
        if (src?.type !== 'character' || tgt?.type !== 'character') return false;
      } else if (linkCategory === 'factions') {
        if (src?.type !== 'faction' && tgt?.type !== 'faction') return false;
      } else if (linkCategory === 'items') {
        if (src?.type !== 'item' && tgt?.type !== 'item') return false;
      } else if (linkCategory === 'locations') {
        const isLocOrEv = (t?: StoryNodeType) => t === 'location' || t === 'event';
        if (!isLocOrEv(src?.type) && !isLocOrEv(tgt?.type)) return false;
      }

      if (!q) return true;
      const srcName = src?.name || l.source;
      const tgtName = tgt?.name || l.target;
      return (
        srcName.toLowerCase().includes(q) ||
        tgtName.toLowerCase().includes(q) ||
        (l.label || '').toLowerCase().includes(q) ||
        (l.category || '').toLowerCase().includes(q)
      );
    });
  }, [linkCategory, links, nodeById, searchQuery]);

  const linkStats = useMemo(() => {
    const participating = new Set<string>();
    const types = new Set<StoryNodeType>();
    links.forEach((l) => {
      const s = nodeById.get(l.source);
      const t = nodeById.get(l.target);
      if (s) {
        participating.add(s.id);
        types.add(s.type);
      }
      if (t) {
        participating.add(t.id);
        types.add(t.type);
      }
    });
    return { participatingCount: participating.size, typeCount: types.size };
  }, [links, nodeById]);

  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) || null : null;

  const openCreateNodeModal = (defaultType: StoryNodeType = 'character') => {
    if (!user || !project || project.isLocalOnly) {
      onOpenAuth();
      return;
    }
    modalSessionRef.current += 1;
    originalListFieldsRef.current = {};
    setEditingNodeId(null);
    setSavingNode(false);
    setForm({ ...EMPTY_FORM, type: defaultType });
    setNodeModalOpen(true);
  };

  const openEditNodeModal = (node: StoryNode) => {
    if (!user || !project || project.isLocalOnly) {
      onOpenAuth();
      return;
    }
    modalSessionRef.current += 1;
    const rawWeapon = node.weapon || '';
    const rawSeniorMembers = node.seniorMembers || '';
    const rawMembers = node.members || '';
    const rawSubFactions = node.subFactions || '';
    const rawCharactersInvolved = node.charactersInvolved || node.characters || '';
    const displayWeapon = formatArrayOrText(rawWeapon);
    const displaySeniorMembers = formatArrayOrText(rawSeniorMembers);
    const displayMembers = formatArrayOrText(rawMembers);
    const displaySubFactions = formatArrayOrText(rawSubFactions);
    const displayCharactersInvolved = formatArrayOrText(rawCharactersInvolved);
    originalListFieldsRef.current = {
      weapon: { raw: rawWeapon, display: displayWeapon },
      seniorMembers: { raw: rawSeniorMembers, display: displaySeniorMembers },
      members: { raw: rawMembers, display: displayMembers },
      subFactions: { raw: rawSubFactions, display: displaySubFactions },
      charactersInvolved: { raw: rawCharactersInvolved, display: displayCharactersInvolved },
    };
    setEditingNodeId(node.id);
    setSavingNode(inFlightNodeSavesRef.current.has(node.id));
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
      weapon: displayWeapon,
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
      seniorMembers: displaySeniorMembers,
      members: displayMembers,
      subFactions: displaySubFactions,
      headquarters: node.headquarters || '',
      motto: node.motto || '',
      chapter: node.chapter || '',
      time: node.time || '',
      location: node.location || '',
      eventType: node.eventType || '',
      importance: node.importance || '',
      charactersInvolved: displayCharactersInvolved,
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

    const targetNodeId = editingNodeId;
    if (targetNodeId && inFlightNodeSavesRef.current.has(targetNodeId)) {
      onNotify('Thực thể này đang được lưu, vui lòng chờ hoàn tất.');
      return;
    }

    const originProjectId = project.id;
    const originModalSession = modalSessionRef.current;
    const origLists = originalListFieldsRef.current;
    if (targetNodeId) inFlightNodeSavesRef.current.add(targetNodeId);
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
        payload.weapon = serializeListField(form.weapon, origLists.weapon);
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
        payload.seniorMembers = serializeListField(form.seniorMembers, origLists.seniorMembers);
        payload.members = serializeListField(form.members, origLists.members);
        payload.subFactions = serializeListField(form.subFactions, origLists.subFactions);
        payload.headquarters = form.headquarters.trim();
        payload.motto = form.motto.trim();
      } else if (form.type === 'event') {
        payload.chapter = form.chapter.trim();
        payload.time = form.time.trim();
        payload.location = form.location.trim();
        payload.eventType = form.eventType.trim();
        payload.importance = form.importance.trim();
        payload.charactersInvolved = serializeListField(
          form.charactersInvolved,
          origLists.charactersInvolved
        );
        payload.cause = form.cause.trim();
        payload.outcome = form.outcome.trim();
      }

      if (targetNodeId) {
        await webApi.updateNode(targetNodeId, payload);
        onNotify(`Đã cập nhật "${form.name.trim()}".`);
      } else {
        await webApi.createNode(originProjectId, payload);
        onNotify(`Đã tạo thực thể "${form.name.trim()}".`);
      }
      if (
        activeProjectIdRef.current === originProjectId &&
        modalSessionRef.current === originModalSession
      ) {
        setNodeModalOpen(false);
        await onRefreshGraph();
      } else if (activeProjectIdRef.current === originProjectId) {
        await onRefreshGraph();
      }
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Không thể lưu thực thể.');
    } finally {
      if (targetNodeId) inFlightNodeSavesRef.current.delete(targetNodeId);
      if (modalSessionRef.current === originModalSession) {
        setSavingNode(false);
      }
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
    if (!nodeById.has(linkSource) || !nodeById.has(linkTarget)) {
      onNotify('Thực thể nguồn hoặc đích không còn tồn tại trong dự án hiện tại.');
      return;
    }
    if (!linkLabel.trim()) {
      onNotify('Vui lòng nhập nhãn mối quan hệ.');
      return;
    }
    const originProjectId = project.id;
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
      if (activeProjectIdRef.current === originProjectId) {
        setLinkLabel('');
        await onRefreshGraph();
      }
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
                onClick={() => postToGraph({ type: 'ZOOM_IN' })}
                title="Phóng to"
              >
                <ZoomIn size={14} />
              </button>
              <button
                type="button"
                className="icon-btn bordered"
                onClick={() => postToGraph({ type: 'ZOOM_OUT' })}
                title="Thu nhỏ"
              >
                <ZoomOut size={14} />
              </button>
              <button
                type="button"
                className="icon-btn bordered"
                onClick={() => {
                  setSelectedNodeId(null);
                  postToGraph({ type: 'RESET_VIEW' });
                }}
                title="Đặt lại góc nhìn & chạy lại hiệu ứng vật lý"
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

      {/* SUB-TAB 1: LIVELY FORCE-DIRECTED GRAPH CANVAS */}
      {subTab === 'graph' && (
        <div className="graph-canvas-wrap">
          <iframe
            ref={iframeRef}
            title="Bản đồ thực thể đồ thị"
            srcDoc={initialGraphHtml}
            className="graph-iframe"
            sandbox="allow-scripts"
          />

          {/* Legend matching App shapes & colors */}
          <div className="graph-legend">
            {(Object.keys(NODE_TYPE_LABELS) as StoryNodeType[]).map((t) => (
              <span key={t} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
                <span style={{ color: NODE_TYPE_COLORS[t], fontSize: 12, lineHeight: 1 }}>
                  {NODE_TYPE_SHAPES[t]}
                </span>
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
                      style={{ height: 28, fontSize: 12, color: 'var(--accent)' }}
                      title="Định vị trên đồ thị"
                      onClick={() => handleFocusNodeOnGraph(node.id)}
                    >
                      <Compass size={12} /> Đồ thị
                    </button>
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

      {/* SUB-TAB 3: UNIFORM LINKS MANAGER */}
      {subTab === 'links' && (
        <div className="editor-scroll-area">
          <div className="outline-container">
            {/* Summary Banner */}
            <div className="links-stats-banner">
              <div className="links-stat-cell">
                <div className="links-stat-value" style={{ color: 'var(--accent)' }}>
                  {links.length}
                </div>
                <div className="links-stat-label">Mối liên kết</div>
              </div>
              <div className="links-stat-cell">
                <div className="links-stat-value">{linkStats.participatingCount}</div>
                <div className="links-stat-label">Thực thể tham gia</div>
              </div>
              <div className="links-stat-cell">
                <div className="links-stat-value" style={{ color: 'var(--node-item)' }}>
                  {linkStats.typeCount}
                </div>
                <div className="links-stat-label">Loại thực thể</div>
              </div>
            </div>

            {/* Create Link Form */}
            <form className="card" onSubmit={handleCreateLink} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <strong style={{ fontSize: 14 }}>Tạo mối quan hệ mới</strong>
                <button type="submit" className="primary-btn" disabled={creatingLink}>
                  {creatingLink ? <Loader2 size={14} className="spin" /> : <Plus size={14} />}
                  <span>Thêm liên kết</span>
                </button>
              </div>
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
            </form>

            {/* Search & Category Filter */}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <div style={{ position: 'relative', flex: 1, minWidth: 220 }}>
                <Search
                  size={14}
                  style={{ position: 'absolute', left: 10, top: 11, color: 'var(--text-muted)' }}
                />
                <input
                  className="text-input"
                  style={{ paddingLeft: 30 }}
                  placeholder="Tìm kiếm nhân vật, nhãn quan hệ..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <div className="chip-row">
                {(
                  [
                    { id: 'all', label: `Tất cả (${links.length})` },
                    { id: 'characters', label: 'Nhân vật ↔ Nhân vật' },
                    { id: 'factions', label: 'Tổ chức' },
                    { id: 'items', label: 'Vật phẩm' },
                    { id: 'locations', label: 'Địa điểm & Sự kiện' },
                  ] as const
                ).map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    className="chip-btn"
                    style={
                      linkCategory === cat.id
                        ? {
                            borderColor: 'var(--accent)',
                            color: 'var(--accent)',
                            background: 'var(--accent-soft)',
                          }
                        : undefined
                    }
                    onClick={() => setLinkCategory(cat.id)}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Uniform 2-Column Relation Cards Grid */}
            {filteredLinks.length === 0 ? (
              <div className="card" style={{ textAlign: 'center', padding: 28, color: 'var(--text-secondary)' }}>
                Không có mối liên kết nào khớp với bộ lọc hiện tại.
              </div>
            ) : (
              <div className="links-cards-grid">
                {filteredLinks.map((l, idx) => {
                  const src = nodeById.get(l.source);
                  const tgt = nodeById.get(l.target);
                  const srcColor = src ? NODE_TYPE_COLORS[src.type] : '#e5a93c';
                  const tgtColor = tgt ? NODE_TYPE_COLORS[tgt.type] : '#e5a93c';
                  const accentColor =
                    (l.tone && LINK_TONE_COLORS[l.tone]) ||
                    (src?.type === 'faction' || tgt?.type === 'faction'
                      ? '#d95a38'
                      : src?.type === 'item' || tgt?.type === 'item'
                        ? '#42b883'
                        : src?.type === 'location' || tgt?.type === 'location'
                          ? '#9f70cf'
                          : src?.type === 'event' || tgt?.type === 'event'
                            ? '#5b8ec2'
                            : '#e5a93c');

                  return (
                    <div
                      key={l.id}
                      className="link-card"
                      style={{ borderLeftColor: accentColor }}
                    >
                      <div className="link-card-head">
                        <span className="link-index-badge">
                          № {String(idx + 1).padStart(2, '0')}
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span className="brand-badge" style={{ fontSize: 10.5 }}>
                            {l.type === 'dashed' ? 'Nét đứt' : 'Nét liền'}
                          </span>
                          <button
                            type="button"
                            className="icon-btn bordered"
                            style={{ color: 'var(--danger)', height: 24, padding: '0 6px' }}
                            title="Xóa mối quan hệ"
                            onClick={() => void handleDeleteLink(l.id)}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>

                      <div className="link-diagram">
                        <div className="link-node-box" title={src?.name || l.source}>
                          <div className="link-node-name">{src?.name || l.source}</div>
                          <div className="link-node-type" style={{ color: srcColor }}>
                            <span>{src ? NODE_TYPE_SHAPES[src.type] : '●'}</span>
                            <span>{src ? NODE_TYPE_LABELS[src.type] : 'Thực thể'}</span>
                          </div>
                        </div>

                        <div className="link-edge-connector" style={{ color: accentColor }}>
                          <span className="link-label-pill" title={l.label || l.category || 'Liên quan'}>
                            {l.label || l.category || 'Liên quan'}
                          </span>
                          <div className="link-arrow-line">
                            <span className={`link-arrow-bar ${l.type === 'dashed' ? 'dashed' : ''}`} />
                            <ArrowRight size={13} />
                          </div>
                        </div>

                        <div className="link-node-box" title={tgt?.name || l.target}>
                          <div className="link-node-name">{tgt?.name || l.target}</div>
                          <div className="link-node-type" style={{ color: tgtColor }}>
                            <span>{tgt ? NODE_TYPE_SHAPES[tgt.type] : '●'}</span>
                            <span>{tgt ? NODE_TYPE_LABELS[tgt.type] : 'Thực thể'}</span>
                          </div>
                        </div>
                      </div>

                      <div className="link-card-foot">
                        <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                          {l.category || 'Quan hệ tùy chỉnh'}
                        </span>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ height: 24, fontSize: 11.5, color: 'var(--accent)', padding: '0 6px' }}
                          onClick={() => handleFocusRelationOnGraph(l.source, l.target)}
                        >
                          Xem trên đồ thị →
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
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
