import React, { useMemo } from 'react';
import { ArrowRight, Compass, Edit3, X } from 'lucide-react';
import {
  calculateAgeFromDob,
  NODE_TYPE_META,
  parseStringList,
} from '../constants/nodeOptions';
import type { StoryLink, StoryNode } from '../types/story';

interface NodeDetailModalProps {
  node: StoryNode | null;
  nodes: StoryNode[];
  links: StoryLink[];
  onClose: () => void;
  onEdit: (node: StoryNode) => void;
  onFocusOnGraph: (nodeId: string) => void;
  onSelectNode: (nodeId: string) => void;
}

function parseSequenceOrder(raw?: string | number): number {
  if (raw === undefined || raw === null) return Number.MAX_SAFE_INTEGER;
  const trimmed = String(raw).trim();
  if (!trimmed) return Number.MAX_SAFE_INTEGER;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : Number.MAX_SAFE_INTEGER;
}

function getDateSortKey(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{3,4})$/);
  if (m) {
    return `${m[3].padStart(4, '0')}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  const y = s.match(/^(\d{3,4})$/);
  if (y) return `${y[1].padStart(4, '0')}-00-00`;
  return '';
}

function dedupeNames(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const cleaned = raw.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

export const NodeDetailModal: React.FC<NodeDetailModalProps> = ({
  node,
  nodes,
  links,
  onClose,
  onEdit,
  onFocusOnGraph,
  onSelectNode,
}) => {
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const derived = useMemo(() => {
    if (!node) return null;
    const nameLower = node.name.trim().toLowerCase();
    const sameTypeSameNameCount = nameLower
      ? nodes.filter(
          (n) => n.type === node.type && n.name.trim().toLowerCase() === nameLower
        ).length
      : 0;
    const matchesSelf = (val?: string) => {
      const s = String(val || '').trim();
      if (!s) return false;
      if (nodeById.has(s)) {
        return s === node.id;
      }
      if (!nameLower || s.toLowerCase() !== nameLower) return false;
      return sameTypeSameNameCount === 1;
    };

    // Connected links
    const connectedLinks = links
      .filter((l) => l.source === node.id || l.target === node.id)
      .map((l) => {
        const isOutgoing = l.source === node.id;
        const otherId = isOutgoing ? l.target : l.source;
        const otherNode = nodeById.get(otherId);
        return {
          link: l,
          isOutgoing,
          otherId,
          otherNode,
        };
      });

    // Character derived data
    const ownedItems: string[] = [];
    const factions: string[] = [];
    const participatedEvents: StoryNode[] = [];

    if (node.type === 'character') {
      ownedItems.push(...parseStringList(node.weapon));
      links.forEach((l) => {
        if (l.source !== node.id && l.target !== node.id) return;
        const cat = (l.category || '').toUpperCase();
        if (cat !== 'OWNS' && cat !== 'EQUIPPED') return;
        const otherId = l.source === node.id ? l.target : l.target === node.id ? l.source : null;
        if (!otherId) return;
        const other = nodeById.get(otherId);
        if (other && other.type === 'item') ownedItems.push(other.name);
      });
      nodes.forEach((n) => {
        if (n.type === 'item' && parseStringList(n.holderOrLocation).some(matchesSelf)) {
          ownedItems.push(n.name);
        }
      });

      type FactionRole = 'Thủ lĩnh' | 'Thành viên cấp cao' | 'Thành viên';
      const rolePriority: Record<FactionRole, number> = {
        'Thủ lĩnh': 3,
        'Thành viên cấp cao': 2,
        'Thành viên': 1,
      };
      const factionNodes = nodes.filter((n) => n.type === 'faction');
      const factionById = new Map<string, StoryNode>();
      const factionByNameLower = new Map<string, StoryNode>();
      factionNodes.forEach((f) => {
        factionById.set(f.id, f);
        const fName = f.name.trim().toLowerCase();
        if (fName && !factionByNameLower.has(fName)) {
          factionByNameLower.set(fName, f);
        }
      });
      const factionMap = new Map<string, { displayName: string; role?: FactionRole }>();
      const upsertFaction = (raw?: string, role?: FactionRole) => {
        const trimmed = String(raw || '').trim();
        if (!trimmed) return;
        const matched = factionById.get(trimmed) || factionByNameLower.get(trimmed.toLowerCase());
        const displayName = matched ? matched.name.trim() : trimmed;
        const key = matched ? `id:${matched.id}` : `name:${displayName.toLowerCase()}`;
        const existing = factionMap.get(key);
        if (!existing) {
          factionMap.set(key, { displayName, role });
        } else if (role && (!existing.role || rolePriority[role] > rolePriority[existing.role])) {
          factionMap.set(key, { displayName: existing.displayName, role });
        }
      };

      if (node.sect?.trim()) {
        parseStringList(node.sect).forEach((s) => upsertFaction(s));
      }
      links.forEach((l) => {
        if (l.source !== node.id && l.target !== node.id) return;
        const cat = (l.category || '').toUpperCase();
        if (cat !== 'LEADER_OF' && cat !== 'SENIOR_MEMBER_OF' && cat !== 'MEMBER_OF') return;
        const otherId = l.source === node.id ? l.target : l.target === node.id ? l.source : null;
        if (!otherId) return;
        const other = nodeById.get(otherId);
        if (other && other.type === 'faction') {
          const roleTag: FactionRole =
            cat === 'LEADER_OF'
              ? 'Thủ lĩnh'
              : cat === 'SENIOR_MEMBER_OF'
                ? 'Thành viên cấp cao'
                : 'Thành viên';
          upsertFaction(other.id, roleTag);
        }
      });
      factionNodes.forEach((n) => {
        if (matchesSelf(n.leader)) upsertFaction(n.id, 'Thủ lĩnh');
        if (parseStringList(n.seniorMembers).some(matchesSelf)) upsertFaction(n.id, 'Thành viên cấp cao');
        if (parseStringList(n.members).some(matchesSelf)) upsertFaction(n.id, 'Thành viên');
      });
      Array.from(factionMap.values())
        .sort((a, b) => (b.role ? rolePriority[b.role] : 0) - (a.role ? rolePriority[a.role] : 0))
        .forEach((entry) => {
          factions.push(entry.role ? `${entry.displayName} (${entry.role})` : entry.displayName);
        });

      const eventMap = new Map<string, StoryNode>();
      nodes.forEach((n) => {
        if (n.type !== 'event') return;
        const participants = parseStringList(n.charactersInvolved || n.characters);
        if (participants.some(matchesSelf)) eventMap.set(n.id, n);
      });
      links.forEach((l) => {
        if ((l.category || '').toUpperCase() !== 'PARTICIPATED_IN') return;
        const otherId = l.source === node.id ? l.target : l.target === node.id ? l.source : null;
        if (!otherId) return;
        const other = nodeById.get(otherId);
        if (other && other.type === 'event') eventMap.set(other.id, other);
      });
      participatedEvents.push(
        ...Array.from(eventMap.values()).sort((a, b) => {
          const timeA = getDateSortKey(a.time);
          const timeB = getDateSortKey(b.time);
          if (timeA && !timeB) return -1;
          if (!timeA && timeB) return 1;
          if (timeA && timeB && timeA !== timeB) return timeA.localeCompare(timeB);
          const seqA = parseSequenceOrder(a.sequenceOrder);
          const seqB = parseSequenceOrder(b.sequenceOrder);
          if (seqA !== seqB) return seqA - seqB;
          return (a.name || '').localeCompare(b.name || '', 'vi');
        })
      );
    }

    // Item derived holders
    const itemHolders: string[] = [];
    if (node.type === 'item') {
      itemHolders.push(...parseStringList(node.holderOrLocation));
      links.forEach((l) => {
        if (l.source !== node.id && l.target !== node.id) return;
        const cat = (l.category || '').toUpperCase();
        if (cat !== 'OWNS' && cat !== 'EQUIPPED') return;
        const otherId = l.source === node.id ? l.target : l.target === node.id ? l.source : null;
        if (!otherId) return;
        const other = nodeById.get(otherId);
        if (other) itemHolders.push(other.name);
      });
      nodes.forEach((n) => {
        if (n.type === 'character' && parseStringList(n.weapon).some(matchesSelf)) {
          itemHolders.push(n.name);
        }
      });
    }

    // Location derived rulers & headquarters
    const locRulers: string[] = [];
    const locHeadquartersOf: string[] = [];
    if (node.type === 'location') {
      if (node.ruler?.trim()) locRulers.push(...parseStringList(node.ruler));
      links.forEach((l) => {
        if (l.source !== node.id && l.target !== node.id) return;
        const cat = (l.category || '').toUpperCase();
        const otherId = l.source === node.id ? l.target : l.target === node.id ? l.source : null;
        if (!otherId) return;
        const other = nodeById.get(otherId);
        if (!other) return;
        if (cat === 'RULER_OF') locRulers.push(other.name);
        if (cat === 'HEADQUARTERS') locHeadquartersOf.push(other.name);
      });
      nodes.forEach((n) => {
        if (n.type === 'faction' && matchesSelf(n.headquarters)) {
          locHeadquartersOf.push(n.name);
        }
      });
    }

    // Faction derived hierarchy, members, ruled locations
    const factionParents: string[] = [];
    const factionSubs: string[] = [];
    const factionSeniors: string[] = [];
    const factionMembers: string[] = [];
    const factionRuledLocs: string[] = [];
    if (node.type === 'faction') {
      factionSubs.push(...parseStringList(node.subFactions));
      factionSeniors.push(...parseStringList(node.seniorMembers));
      factionMembers.push(...parseStringList(node.members));
      links.forEach((l) => {
        if (l.source !== node.id && l.target !== node.id) return;
        const cat = (l.category || '').toUpperCase();
        if (cat === 'SUB_FACTION_OF') {
          if (l.source === node.id) {
            const p = nodeById.get(l.target);
            if (p) factionParents.push(p.name);
          } else if (l.target === node.id) {
            const c = nodeById.get(l.source);
            if (c) factionSubs.push(c.name);
          }
        } else if (cat === 'SENIOR_MEMBER_OF') {
          const other = nodeById.get(l.source === node.id ? l.target : l.source);
          if (other && other.type === 'character') factionSeniors.push(other.name);
        } else if (cat === 'MEMBER_OF') {
          const other = nodeById.get(l.source === node.id ? l.target : l.source);
          if (other && other.type === 'character') factionMembers.push(other.name);
        } else if (cat === 'RULER_OF') {
          const other = nodeById.get(l.source === node.id ? l.target : l.source);
          if (other && other.type === 'location') factionRuledLocs.push(other.name);
        }
      });
      nodes.forEach((n) => {
        if (n.type === 'location' && matchesSelf(n.ruler)) {
          factionRuledLocs.push(n.name);
        }
        if (
          n.type === 'faction' &&
          n.id !== node.id &&
          parseStringList(n.subFactions).some(matchesSelf)
        ) {
          factionParents.push(n.name);
        }
      });
    }

    return {
      connectedLinks,
      ownedItems: dedupeNames(ownedItems),
      factions: dedupeNames(factions),
      participatedEvents,
      itemHolders: dedupeNames(itemHolders),
      locRulers: dedupeNames(locRulers),
      locHeadquartersOf: dedupeNames(locHeadquartersOf),
      factionParents: dedupeNames(factionParents),
      factionSubs: dedupeNames(factionSubs),
      factionSeniors: dedupeNames(factionSeniors),
      factionMembers: dedupeNames(factionMembers),
      factionRuledLocs: dedupeNames(factionRuledLocs),
    };
  }, [links, node, nodeById, nodes]);

  if (!node || !derived) return null;

  const meta = NODE_TYPE_META[node.type];
  const resolvedAge = node.age || calculateAgeFromDob(node.dob);

  const detailRows: Array<{ label: string; value: string; accent?: string }> = [];
  const pushRow = (label: string, value?: string | null, accent?: string) => {
    const cleaned = String(value || '').trim();
    if (cleaned) detailRows.push({ label, value: cleaned, accent });
  };

  pushRow('Phân loại phụ', node.subType);
  if (node.type !== 'event') pushRow('Trạng thái', node.status, '#e5a93c');
  pushRow('Sự kiện trạng thái', node.statusEvent);

  if (node.type === 'character') {
    pushRow('Giới tính', node.gender);
    pushRow('Ngày / Năm sinh', node.dob);
    if (resolvedAge) pushRow('Tuổi', `${resolvedAge} tuổi`);
    pushRow('Nơi sinh ra', node.birthplace ? `📍 ${node.birthplace}` : '');
    if (derived.ownedItems.length > 0) {
      pushRow('Vật phẩm sở hữu', `🗡️ ${derived.ownedItems.join(', ')}`);
    }
    if (derived.factions.length > 0) {
      pushRow('Tổ chức / Nhóm', `🏛️ ${derived.factions.join(', ')}`);
    }
    pushRow('Tính cách', node.personality);
    pushRow('Cách ăn nói / Khẩu ngữ', node.speechStyle);
    pushRow('Mục tiêu / Động cơ', node.goals);
  } else if (node.type === 'item') {
    pushRow('Độ hiếm', node.rarity, '#42b883');
    pushRow('Nguồn gốc', node.origin);
    pushRow('Nguyên tố / Tính chất', node.element);
    if (derived.itemHolders.length > 0) {
      pushRow('Người nắm giữ / Vị trí', `👤 ${derived.itemHolders.join(', ')}`);
    }
  } else if (node.type === 'location') {
    pushRow('Khu vực', node.region);
    pushRow('Khí hậu', node.climate);
    pushRow('Địa thế', node.terrain);
    pushRow('Mức độ nguy hiểm', node.dangerLevel);
    if (derived.locRulers.length > 0) {
      pushRow('Cai quản', `👑 ${derived.locRulers.join(', ')}`);
    }
    if (derived.locHeadquartersOf.length > 0) {
      pushRow('Trụ sở của', `🏛️ ${derived.locHeadquartersOf.join(', ')}`);
    }
  } else if (node.type === 'faction') {
    pushRow('Thủ lĩnh', node.leader);
    pushRow('Lập trường', node.alignment);
    pushRow('Trụ sở', node.headquarters);
    pushRow('Tôn chỉ', node.motto);
    if (derived.factionParents.length > 0) {
      pushRow('Trực thuộc', `🏛️ ${derived.factionParents.join(', ')}`, '#e5a93c');
    }
    if (derived.factionSubs.length > 0) {
      pushRow('Tổ chức trực thuộc', `🏢 ${derived.factionSubs.join(', ')}`);
    }
    if (derived.factionSeniors.length > 0) {
      pushRow('Thành viên cấp cao', `⭐ ${derived.factionSeniors.join(', ')}`, '#e5a93c');
    }
    if (derived.factionMembers.length > 0) {
      pushRow('Thành viên', `👤 ${derived.factionMembers.join(', ')}`);
    }
    if (derived.factionRuledLocs.length > 0) {
      pushRow('Cai quản', `🏰 ${derived.factionRuledLocs.join(', ')}`);
    }
  } else if (node.type === 'event') {
    pushRow('Chương', node.chapter);
    pushRow('Phân loại sự kiện', node.eventType);
    pushRow('Mức độ quan trọng', node.importance, '#e5a93c');
    pushRow('Cung truyện (Arc)', node.arcName);
    if (node.sequenceOrder) pushRow('Thứ tự', `#${node.sequenceOrder}`);
    pushRow('Ngày / Tháng / Năm', node.time ? `📅 ${node.time}` : '');
    pushRow('Địa điểm', node.location);
    pushRow('Nguyên nhân', node.cause);
    pushRow('Xung đột chính', node.conflict);
    pushRow('Kết quả', node.outcome);
    pushRow('Hệ quả cụ thể', node.consequences);
    pushRow('Tác động lâu dài', node.impact);
    const participants = parseStringList(node.charactersInvolved || node.characters);
    if (participants.length > 0) pushRow('Nhân vật tham gia', participants.join(', '));
    pushRow('Vai trò nhân vật', node.characterRoles);
    const evItems = parseStringList(node.itemsInvolved);
    if (evItems.length > 0) pushRow('Vật phẩm liên quan', evItems.join(', '));
    const evFactions = parseStringList(node.factionsInvolved);
    if (evFactions.length > 0) pushRow('Tổ chức liên quan', evFactions.join(', '));
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{
          maxWidth: 680,
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          overflow: 'hidden',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
              <span
                className="node-pill"
                style={{
                  color: meta.color,
                  borderColor: `${meta.color}55`,
                  background: `${meta.color}18`,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <span>{meta.symbol}</span>
                <span>{meta.badgeText}</span>
              </span>
              {node.role && (
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
                  {node.role}
                </span>
              )}
              {node.type !== 'event' && node.status && (
                <span className="brand-badge" style={{ fontSize: 11 }}>
                  {node.status}
                </span>
              )}
            </div>
            <h3 style={{ margin: 0, fontSize: 20, lineHeight: 1.3, wordBreak: 'break-word' }}>
              {node.name}
            </h3>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} title="Đóng">
            <X size={16} />
          </button>
        </div>

        {/* Scrollable body */}
        <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14, paddingRight: 4 }}>
          {node.desc && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: 10,
                background: 'var(--bg-subtle, rgba(255,255,255,0.03))',
                borderLeft: `3px solid ${meta.color}`,
                fontSize: 13.5,
                lineHeight: 1.6,
                color: 'var(--text-primary)',
                whiteSpace: 'pre-wrap',
              }}
            >
              {node.desc}
            </div>
          )}

          {/* Detailed attributes */}
          <div
            style={{
              padding: 14,
              borderRadius: 10,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-elevated, rgba(255,255,255,0.02))',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div
              style={{
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.06em',
                color: 'var(--text-muted)',
                textTransform: 'uppercase',
              }}
            >
              Thuộc tính chi tiết
            </div>

            {detailRows.length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)', fontStyle: 'italic' }}>
                Chưa có thuộc tính chi tiết nào được cập nhật cho thực thể này.
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 8 }}>
                {detailRows.map((row) => (
                  <div
                    key={row.label}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 2,
                      padding: '6px 8px',
                      borderRadius: 8,
                      background: 'var(--bg-card, rgba(255,255,255,0.02))',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{row.label}</span>
                    <span
                      style={{
                        fontSize: 13,
                        color: row.accent || 'var(--text-primary)',
                        lineHeight: 1.45,
                        wordBreak: 'break-word',
                      }}
                    >
                      {row.value}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Character participated events */}
          {node.type === 'character' && (
            <div
              style={{
                padding: 14,
                borderRadius: 10,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-elevated, rgba(255,255,255,0.02))',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: '0.06em',
                  color: 'var(--text-muted)',
                  textTransform: 'uppercase',
                }}
              >
                Sự kiện tham gia ({derived.participatedEvents.length})
              </div>
              {derived.participatedEvents.length === 0 ? (
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)', fontStyle: 'italic' }}>
                  Nhân vật chưa tham gia sự kiện nào.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {derived.participatedEvents.map((ev) => (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => onSelectNode(ev.id)}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 10,
                        padding: '8px 10px',
                        borderRadius: 8,
                        border: '1px solid var(--border-subtle)',
                        background: 'var(--bg-card, transparent)',
                        color: 'var(--text-primary)',
                        cursor: 'pointer',
                        textAlign: 'left',
                      }}
                    >
                      <span style={{ fontSize: 13, fontWeight: 500 }}>⚡ {ev.name}</span>
                      <span style={{ fontSize: 11.5, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                        📅 {ev.time || ev.chapter || 'Chưa rõ ngày'}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Connected graph links */}
          <div
            style={{
              padding: 14,
              borderRadius: 10,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-elevated, rgba(255,255,255,0.02))',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div
              style={{
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.06em',
                color: 'var(--text-muted)',
                textTransform: 'uppercase',
              }}
            >
              Các mối liên kết đồ thị ({derived.connectedLinks.length})
            </div>
            {derived.connectedLinks.length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)', fontStyle: 'italic' }}>
                Chưa có mối liên kết nào gắn với thực thể này.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {derived.connectedLinks.map(({ link, isOutgoing, otherId, otherNode }) => {
                  const otherMeta = otherNode ? NODE_TYPE_META[otherNode.type] : null;
                  return (
                    <button
                      key={link.id}
                      type="button"
                      onClick={() => otherNode && onSelectNode(otherNode.id)}
                      disabled={!otherNode}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '7px 10px',
                        borderRadius: 8,
                        border: '1px solid var(--border-subtle)',
                        background: 'var(--bg-card, transparent)',
                        color: 'var(--text-primary)',
                        cursor: otherNode ? 'pointer' : 'default',
                        textAlign: 'left',
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, minWidth: 0 }}>
                        <span style={{ color: 'var(--accent)', fontWeight: 600 }}>
                          {isOutgoing ? '→' : '←'} {link.label || link.category || 'Liên quan'}
                        </span>
                        <ArrowRight size={12} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                        <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {otherNode?.name || otherId}
                        </span>
                      </span>
                      {otherMeta && (
                        <span
                          className="node-pill"
                          style={{ color: otherMeta.color, fontSize: 10.5, flexShrink: 0 }}
                        >
                          {otherMeta.symbol} {otherMeta.label}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer actions */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            paddingTop: 10,
            borderTop: '1px solid var(--border-subtle)',
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            className="icon-btn bordered"
            style={{ color: 'var(--accent)' }}
            onClick={() => {
              onClose();
              onFocusOnGraph(node.id);
            }}
          >
            <Compass size={13} /> Định vị trên đồ thị
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="icon-btn bordered"
              onClick={() => {
                onClose();
                onEdit(node);
              }}
            >
              <Edit3 size={13} /> Chỉnh sửa
            </button>
            <button type="button" className="primary-btn" onClick={onClose}>
              Đóng
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
