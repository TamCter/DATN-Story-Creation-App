import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  calculateAgeFromDob,
  CHARACTER_PROFESSIONS,
  CHARACTER_STATUS_OPTIONS,
  EVENT_IMPORTANCE_OPTIONS,
  EVENT_TYPE_OPTIONS,
  FACTION_CLASSIFICATIONS,
  FACTION_STATUS_OPTIONS,
  formatDateDDMMYYYY,
  GENDER_OPTIONS,
  ITEM_RARITY_OPTIONS,
  LOCATION_CLIMATE_OPTIONS,
  LOCATION_DANGER_OPTIONS,
  LOCATION_REGION_OPTIONS,
  NODE_TYPE_META,
  parseStringList,
  type SelectOptionItem,
} from '../constants/nodeOptions';
import {
  normalizeSceneCharacterRoles,
  serializeSceneCharacterRoles,
} from '../utils/sceneEventFields';
import type { StoryChapter, StoryLink, StoryNode, StoryNodeType } from '../types/story';

export interface NodeFormValues {
  type: StoryNodeType;
  name: string;
  role: string;
  subType: string;
  status: string;
  statusEvent: string;
  desc: string;
  // Character
  gender: string;
  dob: string;
  age: string;
  birthplace: string;
  weapons: string[];
  personality: string;
  // Outline-only extra variables
  goals: string;
  speechStyle: string;
  // Item
  rarity: string;
  origin: string;
  element: string;
  holderOrLocation: string;
  // Location
  region: string;
  climate: string;
  terrain: string;
  dangerLevel: string;
  ruler: string;
  // Faction
  alignment: string;
  leader: string;
  seniorMembers: string[];
  members: string[];
  subFactions: string[];
  headquarters: string;
  motto: string;
  // Event
  chapter: string;
  time: string;
  location: string;
  eventType: string;
  importance: string;
  arcName: string;
  sequenceOrder: string;
  cause: string;
  conflict: string;
  outcome: string;
  consequences: string;
  impact: string;
  charactersInvolved: string[];
  characterRoles: string;
  itemsInvolved: string[];
  factionsInvolved: string[];
}

export function createEmptyNodeForm(type: StoryNodeType = 'character'): NodeFormValues {
  const meta = NODE_TYPE_META[type];
  return {
    type,
    name: '',
    role: meta.defaultRole,
    subType: '',
    status: meta.defaultStatus,
    statusEvent: '',
    desc: '',
    gender: '',
    dob: '',
    age: '',
    birthplace: '',
    weapons: [],
    personality: '',
    goals: '',
    speechStyle: '',
    rarity: '',
    origin: '',
    element: '',
    holderOrLocation: '',
    region: '',
    climate: '',
    terrain: '',
    dangerLevel: '',
    ruler: '',
    alignment: type === 'faction' ? 'TRUNG LẬP' : '',
    leader: '',
    seniorMembers: [],
    members: [],
    subFactions: [],
    headquarters: '',
    motto: '',
    chapter: '',
    time: '',
    location: '',
    eventType: '',
    importance: '',
    arcName: '',
    sequenceOrder: '',
    cause: '',
    conflict: '',
    outcome: '',
    consequences: '',
    impact: '',
    charactersInvolved: [],
    characterRoles: '',
    itemsInvolved: [],
    factionsInvolved: [],
  };
}

export function storyNodeToFormValues(
  node: StoryNode,
  links: StoryLink[] = [],
  allNodes: StoryNode[] = []
): NodeFormValues {
  const nodeById = new Map(allNodes.map((candidate) => [candidate.id, candidate]));
  const getRelatedCharacterNames = (category: string, excludeSectMembership = false) =>
    links
      .filter((link) => (link.category || '').toUpperCase() === category)
      .map((link) => {
        const otherId =
          link.source === node.id ? link.target : link.target === node.id ? link.source : '';
        return nodeById.get(otherId);
      })
      .filter((candidate): candidate is StoryNode => candidate?.type === 'character')
      .filter(
        (character) =>
          !excludeSectMembership ||
          !parseStringList(character.sect).some(
            (sect) =>
              sect.trim().toLocaleLowerCase() === node.name.trim().toLocaleLowerCase() ||
              sect.trim() === node.id
          )
      )
      .map((character) => character.name);

  return {
    ...createEmptyNodeForm(node.type),
    type: node.type,
    name: node.name || '',
    role: node.role || '',
    subType: node.subType || '',
    status: node.status || NODE_TYPE_META[node.type].defaultStatus,
    statusEvent: node.statusEvent || '',
    desc: node.desc || '',
    gender: node.gender || '',
    dob: formatDateDDMMYYYY(node.dob),
    age: node.age || '',
    birthplace: node.birthplace || '',
    weapons: parseStringList(node.weapon),
    personality: node.personality || '',
    speechStyle: node.speechStyle || '',
    goals: node.goals || '',
    rarity: node.rarity || '',
    origin: node.origin || '',
    element: node.element || '',
    holderOrLocation: node.holderOrLocation || '',
    region: node.region || '',
    climate: node.climate || '',
    terrain: node.terrain || '',
    dangerLevel: node.dangerLevel || '',
    ruler: node.ruler || '',
    alignment: node.alignment || '',
    leader:
      node.leader ||
      (node.type === 'faction' ? getRelatedCharacterNames('LEADER_OF')[0] : '') ||
      '',
    seniorMembers: parseStringList([
      ...parseStringList(node.seniorMembers),
      ...(node.type === 'faction' ? getRelatedCharacterNames('SENIOR_MEMBER_OF') : []),
    ]),
    members: parseStringList([
      ...parseStringList(node.members),
      ...(node.type === 'faction' ? getRelatedCharacterNames('MEMBER_OF', true) : []),
    ]),
    subFactions: parseStringList(node.subFactions),
    headquarters: node.headquarters || '',
    motto: node.motto || '',
    chapter: node.chapter || '',
    time: node.time || '',
    location: node.location || '',
    eventType: node.eventType || '',
    importance: node.importance || '',
    arcName: node.arcName || '',
    sequenceOrder: node.sequenceOrder || '',
    cause: node.cause || '',
    conflict: node.conflict || '',
    outcome: node.outcome || '',
    consequences: node.consequences || '',
    impact: node.impact || '',
    charactersInvolved: parseStringList(node.charactersInvolved || node.characters),
    characterRoles: parseStringList(node.charactersInvolved || node.characters).length
      ? JSON.stringify(
          normalizeSceneCharacterRoles(
            node.characterRoles,
            parseStringList(node.charactersInvolved || node.characters)
          )
        )
      : node.characterRoles || '',
    itemsInvolved: parseStringList(node.itemsInvolved),
    factionsInvolved: parseStringList(node.factionsInvolved),
  };
}

export function formValuesToNodePayload(form: NodeFormValues): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: form.name.trim(),
    type: form.type,
    role: form.role.trim(),
    subType: form.subType.trim(),
    desc: form.desc.trim(),
    goals: form.goals.trim(),
  };

  if (form.type !== 'event') {
    payload.status = form.status.trim() || NODE_TYPE_META[form.type].defaultStatus;
  }

  if (form.type === 'character') {
    payload.gender = form.gender.trim();
    payload.dob = form.dob.trim();
    payload.age = form.age.trim() || calculateAgeFromDob(form.dob);
    payload.birthplace = form.birthplace.trim();
    payload.weapon = form.weapons.length > 0 ? JSON.stringify(form.weapons) : '';
    payload.personality = form.personality.trim();
    payload.speechStyle = form.speechStyle.trim();
    if (form.status === 'Đã chết' || form.status === 'Hồi sinh') {
      payload.statusEvent = form.statusEvent.trim();
    } else {
      payload.statusEvent = '';
    }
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
    payload.alignment = form.alignment.trim() ? form.alignment.trim().toUpperCase() : 'TRUNG LẬP';
    payload.leader = form.leader.trim();
    payload.headquarters = form.headquarters.trim();
    payload.seniorMembers = form.seniorMembers.length > 0 ? JSON.stringify(form.seniorMembers) : '';
    payload.members = form.members.length > 0 ? JSON.stringify(form.members) : '';
    payload.subFactions = form.subFactions.length > 0 ? JSON.stringify(form.subFactions) : '';
    payload.motto = form.motto.trim();
    if (form.status === 'Tạm ngừng' || form.status === 'Suy tàn') {
      payload.statusEvent = form.statusEvent.trim();
    } else {
      payload.statusEvent = '';
    }
  } else if (form.type === 'event') {
    payload.status = '';
    payload.role = form.role.trim() || 'BIẾN CỐ';
    payload.chapter = form.chapter.trim();
    payload.time = form.time.trim();
    payload.location = form.location.trim();
    payload.eventType = form.eventType.trim();
    payload.importance = form.importance.trim();
    payload.arcName = form.arcName.trim();
    payload.sequenceOrder = form.sequenceOrder.trim();
    payload.cause = form.cause.trim();
    payload.conflict = form.conflict.trim();
    payload.outcome = form.outcome.trim();
    payload.consequences = form.consequences.trim();
    payload.impact = form.impact.trim();
    payload.characterRoles = form.charactersInvolved.length
      ? serializeSceneCharacterRoles(form.characterRoles, form.charactersInvolved)
      : form.characterRoles;
    payload.charactersInvolved = JSON.stringify(form.charactersInvolved);
    payload.itemsInvolved = JSON.stringify(form.itemsInvolved);
    payload.factionsInvolved = JSON.stringify(form.factionsInvolved);
  }

  return payload;
}

const CUSTOM_SENTINEL = '__CUSTOM__';

const SelectOrCustomField: React.FC<{
  id?: string;
  value: string;
  onChange: (val: string) => void;
  options: SelectOptionItem[];
  placeholder: string;
  allowCustom?: boolean;
  customPlaceholder?: string;
  disabled?: boolean;
}> = ({
  id,
  value,
  onChange,
  options,
  placeholder,
  allowCustom = false,
  customPlaceholder = 'Nhập giá trị mới...',
  disabled = false,
}) => {
  const isKnownPreset = Boolean(value) && options.some((o) => o.value === value);
  const isCustomValue = Boolean(value) && !isKnownPreset;
  const [customMode, setCustomMode] = useState(isCustomValue);
  const customInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isCustomValue) {
      setCustomMode(true);
    }
  }, [isCustomValue]);

  const showCustomInput = allowCustom && (customMode || isCustomValue);
  const selectVal = showCustomInput
    ? CUSTOM_SENTINEL
    : isKnownPreset || (isCustomValue && !allowCustom)
      ? value
      : '';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
      <select
        id={id}
        className="select-input"
        disabled={disabled}
        value={selectVal}
        onChange={(e) => {
          const next = e.target.value;
          if (next === CUSTOM_SENTINEL) {
            setCustomMode(true);
            if (isKnownPreset) onChange('');
            window.requestAnimationFrame(() => customInputRef.current?.focus());
          } else {
            setCustomMode(false);
            onChange(next);
          }
        }}
      >
        <option value="">{placeholder}</option>
        {options.map((opt) => (
          <option key={`${opt.value}-${opt.label}`} value={opt.value}>
            {opt.icon ? `${opt.icon} ` : ''}
            {opt.label}
            {opt.subtitle ? ` (${opt.subtitle})` : ''}
          </option>
        ))}
        {isCustomValue && !allowCustom && <option value={value}>{value}</option>}
        {allowCustom && <option value={CUSTOM_SENTINEL}>✏️ Tự nhập mới...</option>}
      </select>
      {showCustomInput && (
        <input
          id={id ? `${id}-custom` : undefined}
          ref={customInputRef}
          className="text-input"
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={customPlaceholder}
          aria-label={customPlaceholder}
        />
      )}
    </div>
  );
};

const MultiChipField: React.FC<{
  selected: string[];
  onChange: (next: string[]) => void;
  availableNames: string[];
  icon: string;
  emptyText: string;
  addPlaceholder?: string;
  allowAddCustom?: boolean;
  disabled?: boolean;
}> = ({
  selected,
  onChange,
  availableNames,
  icon,
  emptyText,
  addPlaceholder = 'Nhập tên mới để thêm...',
  allowAddCustom = true,
  disabled = false,
}) => {
  const [customInput, setCustomInput] = useState('');

  const allChips = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const n of [...availableNames, ...selected]) {
      const cleaned = n.trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        list.push(cleaned);
      }
    }
    return list;
  }, [availableNames, selected]);

  const toggleItem = (name: string) => {
    if (disabled) return;
    const key = name.trim().toLowerCase();
    const exists = selected.some((s) => s.trim().toLowerCase() === key);
    if (exists) {
      onChange(selected.filter((s) => s.trim().toLowerCase() !== key));
    } else {
      onChange([...selected, name]);
    }
  };

  const handleAddCustom = () => {
    if (disabled) return;
    const additions = parseStringList(customInput);
    if (additions.length === 0) return;
    const seen = new Set(selected.map((s) => s.trim().toLowerCase()));
    const next = [...selected];
    for (const item of additions) {
      const k = item.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        next.push(item);
      }
    }
    onChange(next);
    setCustomInput('');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
      {allChips.length > 0 ? (
        <div className="chip-row">
          {allChips.map((name) => {
            const key = name.trim().toLowerCase();
            const isSelected = selected.some((s) => s.trim().toLowerCase() === key);
            return (
              <button
                key={key}
                type="button"
                className="chip-btn"
                disabled={disabled}
                style={
                  isSelected
                    ? {
                        borderColor: 'var(--accent)',
                        color: 'var(--accent)',
                        background: 'var(--accent-soft)',
                        fontWeight: 600,
                      }
                    : undefined
                }
                onClick={() => toggleItem(name)}
              >
                {isSelected ? '✓ ' : ''}
                {icon} {name}
              </button>
            );
          })}
        </div>
      ) : (
        <div style={{ fontSize: 12, color: 'var(--text-muted)', fontStyle: 'italic' }}>
          {emptyText}
        </div>
      )}

      {allowAddCustom && (
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            className="text-input"
            style={{ flex: 1, height: 30, fontSize: 12.5 }}
            disabled={disabled}
            value={customInput}
            onChange={(e) => setCustomInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddCustom();
              }
            }}
            placeholder={addPlaceholder}
          />
          <button
            type="button"
            className="icon-btn bordered"
            style={{ height: 30, fontSize: 12, color: 'var(--accent)', borderColor: 'var(--border-gold)' }}
            disabled={disabled || !customInput.trim()}
            onClick={handleAddCustom}
          >
            <Plus size={12} /> Thêm
          </button>
        </div>
      )}
    </div>
  );
};

interface NodeFormFieldsProps {
  form: NodeFormValues;
  onChange: (patch: Partial<NodeFormValues>) => void;
  allNodes: StoryNode[];
  chapters?: StoryChapter[];
  editingNodeId?: string | null;
  allowTypeChange?: boolean;
  allowedTypes?: StoryNodeType[];
  outlineMode?: boolean;
  disabled?: boolean;
}

export const NodeFormFields: React.FC<NodeFormFieldsProps> = ({
  form,
  onChange,
  allNodes,
  chapters = [],
  editingNodeId = null,
  allowTypeChange = true,
  allowedTypes = ['character', 'item', 'location', 'faction', 'event'],
  outlineMode = false,
  disabled = false,
}) => {
  const fieldId = useId();
  // Explicitly track whether age is auto-calculated from DOB or manually overridden by the author
  const [ageSource, setAgeSource] = useState<'auto' | 'manual'>(() =>
    Boolean(form.age.trim()) && !calculateAgeFromDob(form.dob) ? 'manual' : 'auto'
  );
  const prevEditingNodeIdRef = useRef<string | null>(editingNodeId);
  useEffect(() => {
    if (prevEditingNodeIdRef.current !== editingNodeId) {
      prevEditingNodeIdRef.current = editingNodeId;
      setAgeSource(Boolean(form.age.trim()) && !calculateAgeFromDob(form.dob) ? 'manual' : 'auto');
    }
  }, [editingNodeId]);

  const characterNodes = useMemo(() => allNodes.filter((n) => n.type === 'character'), [allNodes]);
  const itemNodes = useMemo(() => allNodes.filter((n) => n.type === 'item'), [allNodes]);
  const locationNodes = useMemo(() => allNodes.filter((n) => n.type === 'location'), [allNodes]);
  const factionNodes = useMemo(() => allNodes.filter((n) => n.type === 'faction'), [allNodes]);
  const eventNodes = useMemo(() => allNodes.filter((n) => n.type === 'event'), [allNodes]);

  const selfLower = form.name.trim().toLowerCase();
  const otherFactionNames = useMemo(
    () =>
      factionNodes
        .filter(
          (f) =>
            (!editingNodeId || f.id !== editingNodeId) &&
            f.name.trim().toLowerCase() !== selfLower
        )
        .map((f) => f.name),
    [editingNodeId, factionNodes, selfLower]
  );

  const meta = NODE_TYPE_META[form.type];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Type Selector Chips */}
      {allowTypeChange && (
        <div className="outline-field">
          <label className="outline-label">Loại phân loại thực thể</label>
          <div className="chip-row">
            {allowedTypes.map((t) => {
              const cfg = NODE_TYPE_META[t];
              const isSelected = form.type === t;
              return (
                <button
                  key={t}
                  type="button"
                  className="chip-btn"
                  disabled={disabled}
                  style={
                    isSelected
                      ? {
                          borderColor: cfg.color,
                          background: `${cfg.color}22`,
                          color: cfg.color,
                          fontWeight: 700,
                        }
                      : { color: cfg.color }
                  }
                  onClick={() =>
                    onChange({
                      type: t,
                      role: cfg.defaultRole,
                      subType: '',
                      status: cfg.defaultStatus,
                    })
                  }
                >
                  {cfg.symbol} {cfg.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Name */}
      <div className="outline-field">
        <label className="outline-label" htmlFor={`${fieldId}-name`}>
          Tên {meta.label.toLowerCase()} *
        </label>
        <input
          id={`${fieldId}-name`}
          className="text-input"
          required
          disabled={disabled}
          value={form.name}
          onChange={(e) => onChange({ name: e.target.value })}
          placeholder={`Nhập tên ${meta.label.toLowerCase()}...`}
        />
      </div>

      {/* ============ 1. DYNAMIC FIELDS FOR CHARACTER ============ */}
      {form.type === 'character' && (
        <div className="node-section-box" style={{ borderColor: `${meta.color}44` }}>
          <div className="node-section-title" style={{ color: meta.color }}>
            THÔNG TIN NHÂN VẬT
          </div>
          <div className="outline-grid" style={{ marginTop: 8 }}>
            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-role`}>
                Vai trò / Nhãn
              </label>
              <input
                id={`${fieldId}-role`}
                className="text-input"
                disabled={disabled}
                value={form.role}
                onChange={(e) => onChange({ role: e.target.value })}
                placeholder="VD: NHÂN VẬT CHÍNH, PHẢN DIỆN, BẠN THÂN..."
              />
            </div>
            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-char-subtype`}>
                Phân loại phụ (Nghề nghiệp)
              </label>
              <SelectOrCustomField
                id={`${fieldId}-char-subtype`}
                value={form.subType}
                onChange={(v) => onChange({ subType: v })}
                options={CHARACTER_PROFESSIONS.map((p) => ({ label: p, value: p, icon: '🎭' }))}
                placeholder="-- Chọn nghề nghiệp --"
                allowCustom
                customPlaceholder="Tự nhập nghề nghiệp khác..."
                disabled={disabled}
              />
            </div>

            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-char-status`}>
                Trạng thái hiện tại
              </label>
              <SelectOrCustomField
                id={`${fieldId}-char-status`}
                value={form.status}
                onChange={(v) => onChange({ status: v })}
                options={CHARACTER_STATUS_OPTIONS}
                placeholder="-- Chọn trạng thái --"
                disabled={disabled}
              />
            </div>

            {(form.status === 'Đã chết' || form.status === 'Hồi sinh') && (
              <div className="outline-field">
                <label className="outline-label" htmlFor={`${fieldId}-char-status-event`}>
                  Sự kiện {form.status === 'Đã chết' ? 'tử nạn' : 'hồi sinh'}
                </label>
                <SelectOrCustomField
                  id={`${fieldId}-char-status-event`}
                  value={form.statusEvent}
                  onChange={(v) => onChange({ statusEvent: v })}
                  options={eventNodes.map((e) => ({
                    label: e.name,
                    value: e.name,
                    subtitle: e.chapter || 'Biến cố',
                    icon: '⚡',
                  }))}
                  placeholder="-- Chọn hoặc bỏ trống --"
                  allowCustom
                  customPlaceholder="Nhập tên sự kiện mới để tự tạo node..."
                  disabled={disabled}
                />
              </div>
            )}

            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-char-gender`}>
                Giới tính
              </label>
              <SelectOrCustomField
                id={`${fieldId}-char-gender`}
                value={form.gender}
                onChange={(v) => onChange({ gender: v })}
                options={GENDER_OPTIONS}
                placeholder="-- Chọn giới tính --"
                disabled={disabled}
              />
            </div>

            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-char-dob`}>
                Ngày / Năm sinh (DD/MM/YYYY)
              </label>
              <input
                id={`${fieldId}-char-dob`}
                className="text-input"
                disabled={disabled}
                value={form.dob}
                onChange={(e) => {
                  const nextDob = e.target.value;
                  const patch: Partial<NodeFormValues> = { dob: nextDob };
                  if (ageSource === 'auto') {
                    patch.age = calculateAgeFromDob(nextDob);
                  }
                  onChange(patch);
                }}
                onBlur={(e) => {
                  const normalizedDob = formatDateDDMMYYYY(e.currentTarget.value);
                  if (normalizedDob === form.dob) return;
                  const patch: Partial<NodeFormValues> = { dob: normalizedDob };
                  if (ageSource === 'auto') {
                    patch.age = calculateAgeFromDob(normalizedDob);
                  }
                  onChange(patch);
                }}
                inputMode="numeric"
                placeholder="DD/MM/YYYY"
              />
            </div>

            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-char-age`}>
                Tuổi
              </label>
              <input
                id={`${fieldId}-char-age`}
                className="text-input"
                disabled={disabled}
                value={form.age}
                onChange={(e) => {
                  setAgeSource(e.target.value.trim() !== '' ? 'manual' : 'auto');
                  onChange({ age: e.target.value });
                }}
                placeholder="Để trống sẽ tự tính theo năm sinh"
              />
            </div>

            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-char-birthplace`}>
                Nơi sinh ra
              </label>
              <SelectOrCustomField
                id={`${fieldId}-char-birthplace`}
                value={form.birthplace}
                onChange={(v) => onChange({ birthplace: v })}
                options={locationNodes.map((loc) => ({
                  label: loc.name,
                  value: loc.name,
                  subtitle: loc.region || 'Địa danh',
                  icon: '📍',
                }))}
                placeholder="-- Chọn địa điểm hoặc bỏ trống --"
                allowCustom
                customPlaceholder="Nhập tên địa điểm mới để tự tạo node..."
                disabled={disabled}
              />
            </div>

            <div className="outline-field outline-field-full">
              <label className="outline-label">Vật phẩm sở hữu (chọn nhiều)</label>
              <MultiChipField
                selected={form.weapons}
                onChange={(next) => onChange({ weapons: next })}
                availableNames={itemNodes.map((i) => i.name)}
                icon="🗡️"
                emptyText="Chưa có node vật phẩm nào. Nhập tên bên dưới để tự tạo vật phẩm mới."
                addPlaceholder="Nhập tên vật phẩm mới để thêm..."
                disabled={disabled}
              />
            </div>

            <div className="outline-field outline-field-full">
              <label className="outline-label">Tính cách</label>
              <input
                className="text-input"
                disabled={disabled}
                value={form.personality}
                onChange={(e) => onChange({ personality: e.target.value })}
                placeholder="VD: Trầm mặc, kiên định, đa nghi..."
              />
            </div>

            <div className="outline-field">
              <label className="outline-label">Cách ăn nói (Khẩu ngữ, thái độ, xưng hô)</label>
              <input
                className="text-input"
                disabled={disabled}
                value={form.speechStyle}
                onChange={(e) => onChange({ speechStyle: e.target.value })}
                placeholder="VD: Nói ngắn gọn, mỉa mai, xưng 'tôi - cậu'..."
              />
            </div>
            <div className="outline-field">
              <label className="outline-label">Mục tiêu động (Dài hạn & Ngắn hạn)</label>
              <input
                className="text-input"
                disabled={disabled}
                value={form.goals}
                onChange={(e) => onChange({ goals: e.target.value })}
                placeholder="Mục tiêu xuyên suốt truyện và mục tiêu từng chương..."
              />
            </div>
          </div>
        </div>
      )}

      {/* ============ 2. DYNAMIC FIELDS FOR ITEM ============ */}
      {form.type === 'item' && (
        <div className="node-section-box" style={{ borderColor: `${meta.color}44` }}>
          <div className="node-section-title" style={{ color: meta.color }}>
            THÔNG TIN VẬT PHẨM
          </div>
          <div className="outline-grid" style={{ marginTop: 8 }}>
            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-item-rarity`}>
                Độ hiếm
              </label>
              <SelectOrCustomField
                id={`${fieldId}-item-rarity`}
                value={form.rarity}
                onChange={(v) => onChange({ rarity: v })}
                options={ITEM_RARITY_OPTIONS}
                placeholder="-- Chọn độ hiếm --"
                disabled={disabled}
              />
            </div>
            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-item-origin`}>
                Nguồn gốc xuất xứ
              </label>
              <SelectOrCustomField
                id={`${fieldId}-item-origin`}
                value={form.origin}
                onChange={(v) => onChange({ origin: v })}
                options={locationNodes.map((loc) => ({
                  label: loc.name,
                  value: loc.name,
                  subtitle: loc.region || 'Địa danh',
                  icon: '📍',
                }))}
                placeholder="-- Chọn nguồn gốc hoặc bỏ trống --"
                allowCustom
                customPlaceholder="Nhập tên địa danh mới để tự tạo node..."
                disabled={disabled}
              />
            </div>
            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-item-holder`}>
                Người sở hữu / Nắm giữ
              </label>
              <SelectOrCustomField
                id={`${fieldId}-item-holder`}
                value={form.holderOrLocation}
                onChange={(v) => onChange({ holderOrLocation: v })}
                options={characterNodes.map((c) => ({
                  label: c.name,
                  value: c.name,
                  subtitle: c.role || 'Nhân vật',
                  icon: '👤',
                }))}
                placeholder="-- Chọn người sở hữu hoặc bỏ trống --"
                allowCustom
                customPlaceholder="Nhập tên nhân vật mới để tự tạo node..."
                disabled={disabled}
              />
            </div>
            <div className="outline-field">
              <label className="outline-label">Thuộc tính / Nguyên tố</label>
              <input
                className="text-input"
                disabled={disabled}
                value={form.element}
                onChange={(e) => onChange({ element: e.target.value })}
                placeholder="VD: Hỏa, Cổ vật, Công nghệ..."
              />
            </div>
          </div>
        </div>
      )}

      {/* ============ 3. DYNAMIC FIELDS FOR LOCATION ============ */}
      {form.type === 'location' && (
        <div className="node-section-box" style={{ borderColor: `${meta.color}44` }}>
          <div className="node-section-title" style={{ color: meta.color }}>
            THÔNG TIN ĐỊA DANH / ĐỊA ĐIỂM
          </div>
          <div className="outline-grid" style={{ marginTop: 8 }}>
            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-loc-region`}>
                Khu vực / Phương hướng
              </label>
              <SelectOrCustomField
                id={`${fieldId}-loc-region`}
                value={form.region}
                onChange={(v) => onChange({ region: v })}
                options={LOCATION_REGION_OPTIONS}
                placeholder="-- Chọn khu vực --"
                allowCustom
                disabled={disabled}
              />
            </div>
            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-loc-danger`}>
                Mức độ nguy hiểm
              </label>
              <SelectOrCustomField
                id={`${fieldId}-loc-danger`}
                value={form.dangerLevel}
                onChange={(v) => onChange({ dangerLevel: v })}
                options={LOCATION_DANGER_OPTIONS}
                placeholder="-- Chọn mức độ nguy hiểm --"
                disabled={disabled}
              />
            </div>
            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-loc-climate`}>
                Khí hậu đặc trưng
              </label>
              <SelectOrCustomField
                id={`${fieldId}-loc-climate`}
                value={form.climate}
                onChange={(v) => onChange({ climate: v })}
                options={LOCATION_CLIMATE_OPTIONS}
                placeholder="-- Chọn khí hậu --"
                allowCustom
                disabled={disabled}
              />
            </div>
            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-loc-ruler`}>
                Thế lực cai quản
              </label>
              <SelectOrCustomField
                id={`${fieldId}-loc-ruler`}
                value={form.ruler}
                onChange={(v) => onChange({ ruler: v })}
                options={factionNodes.map((fac) => ({
                  label: fac.name,
                  value: fac.name,
                  subtitle: fac.alignment || 'Tổ chức',
                  icon: '🏛️',
                }))}
                placeholder="-- Chọn thế lực hoặc bỏ trống --"
                allowCustom
                customPlaceholder="Nhập tên thế lực mới để tự tạo node..."
                disabled={disabled}
              />
            </div>
            <div className="outline-field outline-field-full">
              <label className="outline-label">Địa hình</label>
              <input
                className="text-input"
                disabled={disabled}
                value={form.terrain}
                onChange={(e) => onChange({ terrain: e.target.value })}
                placeholder="VD: Đô thị cổ, Rừng rậm, Pháo đài trên núi..."
              />
            </div>
          </div>
        </div>
      )}

      {/* ============ 4. DYNAMIC FIELDS FOR FACTION ============ */}
      {form.type === 'faction' && (
        <div className="node-section-box" style={{ borderColor: `${meta.color}44` }}>
          <div className="node-section-title" style={{ color: meta.color }}>
            THÔNG TIN TỔ CHỨC / PHE PHÁI
          </div>
          <div className="outline-grid" style={{ marginTop: 8 }}>
            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-faction-alignment`}>
                Vai trò / Xu hướng phe phái
              </label>
              <SelectOrCustomField
                id={`${fieldId}-faction-alignment`}
                value={form.alignment ? form.alignment.toUpperCase() : ''}
                onChange={(v) => onChange({ alignment: v })}
                options={FACTION_CLASSIFICATIONS.map((opt) => ({
                  ...opt,
                  value: opt.value.toUpperCase(),
                }))}
                placeholder="-- Chọn xu hướng --"
                disabled={disabled}
              />
            </div>
            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-faction-subtype`}>
                Phân loại tổ chức
              </label>
              <SelectOrCustomField
                id={`${fieldId}-faction-subtype`}
                value={form.subType}
                onChange={(v) => onChange({ subType: v })}
                options={[
                  'Chính phái',
                  'Tà phái',
                  'Trung lập',
                  'Tổ chức ngầm',
                  'Hoàng gia',
                  'Thương hội',
                ].map((label) => ({ label, value: label, icon: '🏛️' }))}
                placeholder="-- Chọn phân loại tổ chức --"
                allowCustom
                customPlaceholder="Tự nhập phân loại tổ chức..."
                disabled={disabled}
              />
            </div>
            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-faction-status`}>
                Trạng thái tổ chức
              </label>
              <SelectOrCustomField
                id={`${fieldId}-faction-status`}
                value={form.status}
                onChange={(v) => onChange({ status: v })}
                options={FACTION_STATUS_OPTIONS}
                placeholder="-- Chọn trạng thái --"
                disabled={disabled}
              />
            </div>

            {(form.status === 'Tạm ngừng' || form.status === 'Suy tàn') && (
              <div className="outline-field outline-field-full">
                <label className="outline-label" htmlFor={`${fieldId}-faction-status-event`}>
                  Sự kiện dẫn đến thay đổi trạng thái
                </label>
                <SelectOrCustomField
                  id={`${fieldId}-faction-status-event`}
                  value={form.statusEvent}
                  onChange={(v) => onChange({ statusEvent: v })}
                  options={eventNodes.map((e) => ({
                    label: e.name,
                    value: e.name,
                    subtitle: e.chapter || 'Biến cố',
                    icon: '⚡',
                  }))}
                  placeholder="-- Chọn hoặc bỏ trống --"
                  allowCustom
                  customPlaceholder="Nhập tên sự kiện mới để tự tạo node..."
                  disabled={disabled}
                />
              </div>
            )}

            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-faction-leader`}>
                Người đại diện / Thủ lĩnh
              </label>
              <SelectOrCustomField
                id={`${fieldId}-faction-leader`}
                value={form.leader}
                onChange={(v) => onChange({ leader: v })}
                options={characterNodes.map((c) => ({
                  label: c.name,
                  value: c.name,
                  subtitle: c.role || 'Nhân vật',
                  icon: '👤',
                }))}
                placeholder="-- Chọn thủ lĩnh hoặc bỏ trống --"
                allowCustom
                customPlaceholder="Nhập tên thủ lĩnh mới để tự tạo node..."
                disabled={disabled}
              />
            </div>
            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-faction-hq`}>
                Trụ sở / Cơ sở
              </label>
              <SelectOrCustomField
                id={`${fieldId}-faction-hq`}
                value={form.headquarters}
                onChange={(v) => onChange({ headquarters: v })}
                options={locationNodes.map((l) => ({
                  label: l.name,
                  value: l.name,
                  subtitle: l.region || 'Địa danh',
                  icon: '📍',
                }))}
                placeholder="-- Chọn căn cứ hoặc bỏ trống --"
                allowCustom
                customPlaceholder="Nhập tên căn cứ mới để tự tạo node..."
                disabled={disabled}
              />
            </div>

            <div className="outline-field outline-field-full">
              <label className="outline-label">Thành viên cấp cao (chọn nhiều)</label>
              <MultiChipField
                selected={form.seniorMembers}
                onChange={(next) => onChange({ seniorMembers: next })}
                availableNames={characterNodes.map((c) => c.name)}
                icon="⭐"
                emptyText="Chưa có node nhân vật nào. Nhập tên bên dưới để thêm."
                addPlaceholder="Nhập tên thành viên cấp cao mới..."
                disabled={disabled}
              />
            </div>

            <div className="outline-field outline-field-full">
              <label className="outline-label">Thành viên (chọn nhiều)</label>
              <MultiChipField
                selected={form.members}
                onChange={(next) => onChange({ members: next })}
                availableNames={characterNodes.map((c) => c.name)}
                icon="👤"
                emptyText="Chưa có node nhân vật nào. Nhập tên bên dưới để thêm."
                addPlaceholder="Nhập tên thành viên mới..."
                disabled={disabled}
              />
            </div>

            <div className="outline-field outline-field-full">
              <label className="outline-label">Tổ chức trực thuộc / Dưới trướng (chọn nhiều)</label>
              <MultiChipField
                selected={form.subFactions}
                onChange={(next) => onChange({ subFactions: next })}
                availableNames={otherFactionNames}
                icon="🏢"
                emptyText="Chưa có tổ chức nào khác. Nhập tên bên dưới để thêm."
                addPlaceholder="Nhập tên tổ chức trực thuộc mới..."
                disabled={disabled}
              />
            </div>

            <div className="outline-field outline-field-full">
              <label className="outline-label">Tôn chỉ / Khẩu hiệu</label>
              <input
                className="text-input"
                disabled={disabled}
                value={form.motto}
                onChange={(e) => onChange({ motto: e.target.value })}
                placeholder="VD: Trật tự trên hết..."
              />
            </div>
          </div>
        </div>
      )}

      {/* ============ 5. DYNAMIC FIELDS FOR EVENT ============ */}
      {form.type === 'event' && (
        <div className="node-section-box" style={{ borderColor: `${meta.color}44` }}>
          <div className="node-section-title" style={{ color: meta.color }}>
            THÔNG TIN SỰ KIỆN / BIẾN CỐ
          </div>
          <div className="outline-grid" style={{ marginTop: 8 }}>
            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-event-type`}>
                Phân loại sự kiện
              </label>
              <SelectOrCustomField
                id={`${fieldId}-event-type`}
                value={form.eventType}
                onChange={(v) => onChange({ eventType: v })}
                options={EVENT_TYPE_OPTIONS}
                placeholder="-- Chọn phân loại --"
                allowCustom
                disabled={disabled}
              />
            </div>
            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-event-importance`}>
                Mức độ quan trọng
              </label>
              <SelectOrCustomField
                id={`${fieldId}-event-importance`}
                value={form.importance}
                onChange={(v) => onChange({ importance: v })}
                options={EVENT_IMPORTANCE_OPTIONS}
                placeholder="-- Chọn mức độ --"
                disabled={disabled}
              />
            </div>
            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-event-chapter`}>
                Chương
              </label>
              {(() => {
                const chapterOptions: SelectOptionItem[] = chapters.map((ch) => ({
                  label: `Chương ${ch.chapterNumber}: ${ch.title}`,
                  value: ch.id,
                  icon: '📖',
                }));
                const currentChapter = form.chapter.trim();
                const hasIdMatch =
                  Boolean(currentChapter) && chapterOptions.some((opt) => opt.value === currentChapter);
                if (currentChapter && !hasIdMatch) {
                  const legacyMatch = chapters.find(
                    (ch) => ch.title === currentChapter || ch.code === currentChapter
                  );
                  chapterOptions.unshift({
                    label: legacyMatch
                      ? `Chương ${legacyMatch.chapterNumber}: ${legacyMatch.title} (cũ)`
                      : currentChapter,
                    value: currentChapter,
                    icon: '📖',
                  });
                }
                return (
                  <SelectOrCustomField
                    id={`${fieldId}-event-chapter`}
                    value={form.chapter}
                    onChange={(v) => onChange({ chapter: v })}
                    options={chapterOptions}
                    placeholder="-- Chọn chương --"
                    disabled={disabled}
                  />
                );
              })()}
            </div>
            <div className="outline-field">
              <label className="outline-label" htmlFor={`${fieldId}-event-location`}>
                Nơi diễn ra
              </label>
              <SelectOrCustomField
                id={`${fieldId}-event-location`}
                value={form.location}
                onChange={(v) => onChange({ location: v })}
                options={locationNodes.map((loc) => ({
                  label: loc.name,
                  value: loc.name,
                  subtitle: loc.region || 'Địa danh',
                  icon: '📍',
                }))}
                placeholder="-- Chọn nơi diễn ra hoặc bỏ trống --"
                disabled={disabled}
              />
            </div>
            <div className="outline-field">
              <label className="outline-label">Ngày / Tháng / Năm diễn ra (DD/MM/YYYY)</label>
              <input
                className="text-input"
                disabled={disabled}
                value={form.time}
                onChange={(e) => onChange({ time: e.target.value })}
                placeholder="DD/MM/YYYY"
              />
            </div>
            <div className="outline-field">
              <label className="outline-label">Cung truyện (Arc)</label>
              <input
                className="text-input"
                disabled={disabled}
                value={form.arcName}
                onChange={(e) => onChange({ arcName: e.target.value })}
                placeholder="VD: Hồi 1 — Khởi đầu"
              />
            </div>
            <div className="outline-field">
              <label className="outline-label">Thứ tự</label>
              <input
                className="text-input"
                disabled={disabled}
                value={form.sequenceOrder}
                onChange={(e) => onChange({ sequenceOrder: e.target.value })}
                placeholder="VD: 1, 2, 3..."
              />
            </div>

            <div className="outline-field outline-field-full">
              <label className="outline-label" htmlFor={`${fieldId}-event-cause`}>
                Nguyên nhân / Ngòi nổ
              </label>
              <SelectOrCustomField
                id={`${fieldId}-event-cause`}
                value={form.cause}
                onChange={(v) => onChange({ cause: v })}
                options={eventNodes
                  .filter((ev) => ev.id !== editingNodeId)
                  .map((ev) => ({
                    label: ev.name,
                    value: ev.name,
                    subtitle: ev.time || 'Sự kiện trước',
                    icon: '🔗',
                  }))}
                placeholder="-- Chọn sự kiện nguyên nhân hoặc nhập tự do --"
                allowCustom
                customPlaceholder="Nhập nguyên nhân hoặc tên sự kiện..."
                disabled={disabled}
              />
            </div>

            <div className="outline-field">
              <label className="outline-label">Xung đột chính</label>
              <input
                className="text-input"
                disabled={disabled}
                value={form.conflict}
                onChange={(e) => onChange({ conflict: e.target.value })}
                placeholder="Ai đối đầu ai / vấn đề cốt lõi..."
              />
            </div>
            <div className="outline-field">
              <label className="outline-label">Kết quả trực tiếp</label>
              <input
                className="text-input"
                disabled={disabled}
                value={form.outcome}
                onChange={(e) => onChange({ outcome: e.target.value })}
                placeholder="Ai thắng/thua, mục tiêu có đạt không..."
              />
            </div>
            <div className="outline-field">
              <label className="outline-label">Hệ quả cụ thể / Thay đổi trạng thái</label>
              <input
                className="text-input"
                disabled={disabled}
                value={form.consequences}
                onChange={(e) => onChange({ consequences: e.target.value })}
                placeholder="VD: Nhân vật A bị thương, vật phẩm B bị gãy..."
              />
            </div>
            <div className="outline-field">
              <label className="outline-label">Tác động lâu dài</label>
              <input
                className="text-input"
                disabled={disabled}
                value={form.impact}
                onChange={(e) => onChange({ impact: e.target.value })}
                placeholder="Ảnh hưởng dài hạn đến mạch truyện..."
              />
            </div>

            <div className="outline-field outline-field-full">
              <label className="outline-label">Nhân vật tham gia</label>
              <MultiChipField
                selected={form.charactersInvolved}
                onChange={(next) =>
                  onChange({
                    charactersInvolved: next,
                    characterRoles: serializeSceneCharacterRoles(form.characterRoles, next),
                  })
                }
                availableNames={characterNodes.map((c) => c.name)}
                icon="👤"
                emptyText="Chưa có node nhân vật nào trong dự án."
                addPlaceholder="Nhập tên nhân vật tham gia..."
                disabled={disabled}
              />
            </div>

            <div className="outline-field outline-field-full">
              <label className="outline-label">Vai trò nhân vật trong sự kiện</label>
              {form.charactersInvolved.length > 0 ? (
                <div className="outline-grid">
                  {form.charactersInvolved.map((character) => {
                    const roles = normalizeSceneCharacterRoles(
                      form.characterRoles,
                      form.charactersInvolved
                    );
                    return (
                      <div className="outline-field" key={character}>
                        <label className="outline-label">{character}</label>
                        <input
                          className="text-input"
                          disabled={disabled}
                          value={roles[character] || ''}
                          onChange={(e) =>
                            onChange({
                              characterRoles: JSON.stringify({
                                ...roles,
                                [character]: e.target.value,
                              }),
                            })
                          }
                          onBlur={(e) =>
                            onChange({
                              characterRoles: serializeSceneCharacterRoles(
                                JSON.stringify({
                                  ...roles,
                                  [character]: e.currentTarget.value,
                                }),
                                form.charactersInvolved
                              ),
                            })
                          }
                          placeholder={`Vai trò của ${character} trong sự kiện`}
                        />
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="outline-hint">
                  Chọn nhân vật tham gia để nhập vai trò cho từng người.
                </div>
              )}
            </div>

            <div className="outline-field outline-field-full">
              <label className="outline-label">Vật phẩm liên quan</label>
              <MultiChipField
                selected={form.itemsInvolved}
                onChange={(next) => onChange({ itemsInvolved: next })}
                availableNames={itemNodes.map((i) => i.name)}
                icon="🗡️"
                emptyText="Chưa có node vật phẩm nào trong dự án."
                allowAddCustom={false}
                disabled={disabled}
              />
            </div>

            <div className="outline-field outline-field-full">
              <label className="outline-label">Tổ chức / Phe phái liên quan</label>
              <MultiChipField
                selected={form.factionsInvolved}
                onChange={(next) => onChange({ factionsInvolved: next })}
                availableNames={factionNodes.map((f) => f.name)}
                icon="🏛️"
                emptyText="Chưa có node tổ chức nào trong dự án."
                allowAddCustom={false}
                disabled={disabled}
              />
            </div>
          </div>
        </div>
      )}

      {/* Outline-only Goals for non-character types */}
      {outlineMode && form.type !== 'character' && (
        <div className="outline-field">
          <label className="outline-label">Mục tiêu / Vai trò trong cốt truyện</label>
          <input
            className="text-input"
            disabled={disabled}
            value={form.goals}
            onChange={(e) => onChange({ goals: e.target.value })}
            placeholder="Vai trò của thực thể này trong mạch truyện chính..."
          />
        </div>
      )}

      {/* Description */}
      <div className="outline-field">
        <label className="outline-label">Mô tả chi tiết</label>
        <textarea
          className="outline-textarea"
          rows={3}
          disabled={disabled}
          value={form.desc}
          onChange={(e) => onChange({ desc: e.target.value })}
          placeholder="Ghi chú bối cảnh, lai lịch, ngoại hình, điểm mạnh/yếu, cốt truyện liên quan..."
        />
      </div>
    </div>
  );
};
