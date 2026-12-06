export interface GenerateGraphHtmlOptions {
  nodes: any[];
  edges?: any[];
  links?: any[];
  selectedNodeId?: string | null;
  activeFilter?: string | null;
  backgroundColor?: string;
  iconSvgs?: Record<string, string>;
}

export function generateGraphHtml(options: GenerateGraphHtmlOptions): string {
  const {
    nodes = [],
    edges = [],
    links = [],
    selectedNodeId = null,
    activeFilter = null,
    backgroundColor = '#12100d',
    iconSvgs = {},
  } = options;

  const graphEdges =
    Array.isArray(edges) && edges.length > 0
      ? edges
      : Array.isArray(links) && links.length > 0
        ? links
        : [];

  const serializeInlineScriptValue = (value: unknown) =>
    JSON.stringify(value)
      .replace(/</g, '\\u003C')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029')
      .replace(/<\/script>/gi, '<\\/script>');

  const serializedNodes = serializeInlineScriptValue(nodes);
  const serializedEdges = serializeInlineScriptValue(graphEdges);
  const serializedSelectedId = serializeInlineScriptValue(selectedNodeId || null);
  const serializedFilter = serializeInlineScriptValue(activeFilter || null);
  const serializedIconSvgs = serializeInlineScriptValue(iconSvgs);

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=5.0, user-scalable=no" />
  <title>Sơ đồ Thực Thể</title>
  <style>
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
      user-select: none;
      -webkit-user-select: none;
    }
    html, body {
      width: 100%;
      height: 100%;
      overflow: hidden;
      background-color: ${backgroundColor};
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Serif", Georgia, serif;
    }
    #canvasWrapper {
      position: relative;
      width: 100%;
      height: 100%;
      overflow: hidden;
    }
    canvas {
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      touch-action: none;
      display: block;
      cursor: grab;
    }
    canvas.dragging {
      cursor: grabbing;
    }
    canvas.hovering {
      cursor: pointer;
    }
  </style>
</head>
<body>
  <div id="canvasWrapper">
    <canvas id="graphCanvas"></canvas>
  </div>

  <script>
    (function() {
      var initialNodes = ${serializedNodes};
      var initialEdges = ${serializedEdges};
      var selectedId = ${serializedSelectedId};
      var currentFilter = ${serializedFilter};
      var iconSvgByType = ${serializedIconSvgs};
      var iconImagesByType = {};
      Object.keys(iconSvgByType).forEach(function(type) {
        var image = new Image();
        image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(iconSvgByType[type]);
        iconImagesByType[type] = image;
      });

      var canvas = document.getElementById('graphCanvas');
      var ctx = canvas.getContext('2d');
      var dpr = window.devicePixelRatio || 1;

      var width = 0;
      var height = 0;

      // Color & Shape config matching app oriental theme
      var TYPE_CONFIG = {
        character: {
          color: '#e5a93c',
          glow: 'rgba(229, 169, 60, 0.45)',
          name: 'Nhân vật',
          shape: 'circle',
          radius: 20
        },
        item: {
          color: '#42b883',
          glow: 'rgba(66, 184, 131, 0.45)',
          name: 'Vật phẩm',
          shape: 'diamond',
          radius: 19
        },
        faction: {
          color: '#d95a38',
          glow: 'rgba(217, 90, 56, 0.45)',
          name: 'Tổ chức',
          shape: 'hexagon',
          radius: 21
        },
        event: {
          color: '#5b8ec2',
          glow: 'rgba(91, 142, 194, 0.45)',
          name: 'Sự kiện',
          shape: 'square',
          radius: 19
        },
        location: {
          color: '#9f70cf',
          glow: 'rgba(159, 112, 207, 0.45)',
          name: 'Địa điểm',
          shape: 'triangle',
          radius: 21
        }
      };

      var camera = {
        x: 0,
        y: 0,
        zoom: 1.0,
        minZoom: 0.4,
        maxZoom: 3.0
      };

      var nodes = [];
      var edges = [];
      var nodeMap = {};
      var isPhysicsActive = true;
      var energy = 1.0;

      var isDraggingNode = false;
      var isPanning = false;
      var draggedNode = null;
      var hoveredNodeId = null;
      var hasPointerMoved = false;
      var startPointer = { x: 0, y: 0 };
      var lastPointer = { x: 0, y: 0 };
      var initialPinchDistance = null;
      var initialPinchZoom = 1.0;

      function sendToApp(payload) {
        var message = JSON.stringify(payload);
        try {
          if (window.parent && window.parent !== window) {
            window.parent.postMessage(message, '*');
          }
        } catch (e) {
          console.error('[GraphIframe] Send error:', e);
        }
      }

      function resize() {
        width = window.innerWidth;
        height = window.innerHeight;
        canvas.width = width * dpr;
        canvas.height = height * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      function initNodes(rawNodes) {
        var count = rawNodes.length;
        var cx = width / 2;
        var cy = height / 2;
        var radius = Math.min(width, height) * 0.34;
        var priorNodeMap = Object.assign({}, nodeMap);

        nodes = rawNodes.map(function(n, index) {
          var existingNode = priorNodeMap[String(n.id)];
          var hasValidCoords = typeof n.x === 'number' && typeof n.y === 'number' && (n.x !== 0 || n.y !== 0);
          var angle = (index / (count || 1)) * 2 * Math.PI;
          var initX = hasValidCoords ? n.x : cx + radius * Math.cos(angle);
          var initY = hasValidCoords ? n.y : cy + radius * Math.sin(angle);
          var rebuiltNode = {
            id: String(n.id),
            name: n.name || 'Thực thể',
            type: n.type || 'character',
            role: n.role || '',
            desc: n.desc || '',
            status: n.status || '',
            x: existingNode ? existingNode.x : initX,
            y: existingNode ? existingNode.y : initY,
            vx: existingNode ? (typeof existingNode.vx === 'number' ? existingNode.vx : 0) : 0,
            vy: existingNode ? (typeof existingNode.vy === 'number' ? existingNode.vy : 0) : 0,
            raw: n
          };

          if (draggedNode && String(draggedNode.id) === String(n.id)) {
            draggedNode = rebuiltNode;
          }

          return rebuiltNode;
        });

        nodeMap = {};
        for (var i = 0; i < nodes.length; i++) {
          nodeMap[nodes[i].id] = nodes[i];
        }
      }

      var TONE_COLORS = {
        loyalty: { active: '#f0b84c', muted: 'rgba(229, 169, 60, 0.48)', arrow: 'rgba(229, 169, 60, 0.75)' },
        hostile: { active: '#e05a47', muted: 'rgba(224, 90, 71, 0.5)', arrow: 'rgba(224, 90, 71, 0.78)' },
        possession: { active: '#42b883', muted: 'rgba(66, 184, 131, 0.48)', arrow: 'rgba(66, 184, 131, 0.75)' },
        sect: { active: '#d95a38', muted: 'rgba(217, 90, 56, 0.48)', arrow: 'rgba(217, 90, 56, 0.75)' },
        event: { active: '#5b8ec2', muted: 'rgba(91, 142, 194, 0.48)', arrow: 'rgba(91, 142, 194, 0.75)' },
        location: { active: '#9f70cf', muted: 'rgba(159, 112, 207, 0.48)', arrow: 'rgba(159, 112, 207, 0.75)' }
      };

      function initEdges(rawEdges) {
        edges = (rawEdges || []).map(function(e) {
          return {
            id: String(e.id || (e.source + '->' + e.target)),
            source: String(e.source),
            target: String(e.target),
            label: e.label || '',
            type: e.type || 'solid',
            tone: e.tone || 'loyalty'
          };
        });
      }

      function updatePhysics() {
        if (energy < 0.005) {
          isPhysicsActive = false;
          return;
        }

        var count = nodes.length;
        if (count === 0) return;

        for (var i = 0; i < count; i++) {
          var a = nodes[i];
          for (var j = i + 1; j < count; j++) {
            var b = nodes[j];
            var dx = b.x - a.x;
            var dy = b.y - a.y;
            var distSq = dx * dx + dy * dy || 1;
            var dist = Math.sqrt(distSq);
            var minSpace = 120;

            if (dist < minSpace * 2.8) {
              var force = (minSpace * minSpace) / (distSq * 0.75 + 80);
              var fx = (dx / dist) * force;
              var fy = (dy / dist) * force;
              if (a !== draggedNode) {
                a.vx -= fx;
                a.vy -= fy;
              }
              if (b !== draggedNode) {
                b.vx += fx;
                b.vy += fy;
              }
            }
          }
        }

        for (var k = 0; k < edges.length; k++) {
          var edge = edges[k];
          var srcNode = nodeMap[edge.source];
          var tgtNode = nodeMap[edge.target];
          if (!srcNode || !tgtNode) continue;

          var ex = tgtNode.x - srcNode.x;
          var ey = tgtNode.y - srcNode.y;
          var eDist = Math.sqrt(ex * ex + ey * ey) || 1;
          var targetDist = 145;
          var spring = (eDist - targetDist) * 0.035;
          var sfx = (ex / eDist) * spring;
          var sfy = (ey / eDist) * spring;

          if (srcNode !== draggedNode) {
            srcNode.vx += sfx;
            srcNode.vy += sfy;
          }
          if (tgtNode !== draggedNode) {
            tgtNode.vx -= sfx;
            tgtNode.vy -= sfy;
          }
        }

        var cx = width / 2;
        var cy = height / 2;
        var totalMove = 0;

        for (var m = 0; m < count; m++) {
          var node = nodes[m];
          if (node === draggedNode) continue;

          var gdx = cx - node.x;
          var gdy = cy - node.y;
          node.vx += gdx * 0.002;
          node.vy += gdy * 0.002;

          node.vx *= 0.82;
          node.vy *= 0.82;

          node.x += node.vx;
          node.y += node.vy;

          totalMove += Math.abs(node.vx) + Math.abs(node.vy);
        }

        energy = totalMove / (count || 1);
      }

      function wakePhysics() {
        energy = 0.65;
        isPhysicsActive = true;
      }

      function focusRelation(sourceId, targetId) {
        var source = nodeMap[String(sourceId)];
        var target = nodeMap[String(targetId)];
        if (!source || !target) return;

        var spacing = Math.max(95, Math.min(width * 0.2, 150));
        source.x = width / 2 - spacing;
        source.y = height / 2;
        source.vx = 0;
        source.vy = 0;
        target.x = width / 2 + spacing;
        target.y = height / 2;
        target.vx = 0;
        target.vy = 0;
        selectedId = String(sourceId);
        camera.x = 0;
        camera.y = 0;
        camera.zoom = 1.1;
        energy = 0;
        isPhysicsActive = false;
      }

      function focusNode(nodeId) {
        var root = nodeMap[String(nodeId)];
        if (!root) return;

        var connectedNodes = [];
        var connectedIds = {};
        edges.forEach(function(edge) {
          var neighborId = edge.source === root.id ? edge.target : edge.target === root.id ? edge.source : null;
          var neighbor = neighborId && nodeMap[neighborId];
          if (neighbor && !connectedIds[neighbor.id]) {
            connectedIds[neighbor.id] = true;
            connectedNodes.push(neighbor);
          }
        });

        var centerX = width / 2;
        var centerY = height / 2;
        var radius = Math.max(105, Math.min(width, height) * 0.28);
        root.x = centerX;
        root.y = centerY;
        root.vx = 0;
        root.vy = 0;
        connectedNodes.forEach(function(node, index) {
          var angle = (index / Math.max(connectedNodes.length, 1)) * Math.PI * 2;
          node.x = centerX + Math.cos(angle) * radius;
          node.y = centerY + Math.sin(angle) * radius;
          node.vx = 0;
          node.vy = 0;
        });

        selectedId = root.id;
        camera.x = 0;
        camera.y = 0;
        camera.zoom = 1.05;
        energy = 0;
        isPhysicsActive = false;
      }

      function screenToWorld(sx, sy) {
        return {
          x: (sx - width / 2) / camera.zoom + width / 2 - camera.x,
          y: (sy - height / 2) / camera.zoom + height / 2 - camera.y
        };
      }

      function worldToScreen(wx, wy) {
        return {
          x: (wx - width / 2 + camera.x) * camera.zoom + width / 2,
          y: (wy - height / 2 + camera.y) * camera.zoom + height / 2
        };
      }

      function getNodeAt(screenX, screenY) {
        var world = screenToWorld(screenX, screenY);
        for (var i = nodes.length - 1; i >= 0; i--) {
          var n = nodes[i];
          if (currentFilter && n.type !== currentFilter) continue;
          var cfg = TYPE_CONFIG[n.type] || TYPE_CONFIG.character;
          var hitRadius = Math.max(cfg.radius, 28);
          var dist = Math.hypot(world.x - n.x, world.y - n.y);
          if (dist <= hitRadius) {
            return n;
          }
        }
        return null;
      }

      function drawShape(type, x, y, radius, color, isSelected, isHovered) {
        ctx.beginPath();
        if (type === 'circle') {
          ctx.arc(x, y, radius, 0, Math.PI * 2);
        } else if (type === 'diamond') {
          ctx.moveTo(x, y - radius * 1.15);
          ctx.lineTo(x + radius * 1.15, y);
          ctx.lineTo(x, y + radius * 1.15);
          ctx.lineTo(x - radius * 1.15, y);
          ctx.closePath();
        } else if (type === 'hexagon') {
          for (var i = 0; i < 6; i++) {
            var a = (i * Math.PI) / 3 - Math.PI / 6;
            var px = x + radius * 1.15 * Math.cos(a);
            var py = y + radius * 1.15 * Math.sin(a);
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
        } else if (type === 'square') {
          var s = radius * 1.8;
          var half = s / 2;
          ctx.rect(x - half, y - half, s, s);
        } else if (type === 'triangle') {
          ctx.moveTo(x, y - radius * 1.25);
          ctx.lineTo(x + radius * 1.15, y + radius * 0.85);
          ctx.lineTo(x - radius * 1.15, y + radius * 0.85);
          ctx.closePath();
        }

        ctx.fillStyle = '#171410';
        ctx.fill();

        ctx.lineWidth = isSelected ? 3.5 : isHovered ? 2.8 : 2;
        ctx.strokeStyle = color;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(x, y, isSelected ? 6.5 : isHovered ? 5.5 : 4.5, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      }

      function drawTypeIcon(type, x, y, radius) {
        var image = iconImagesByType[type];
        if (!image || !image.complete || !image.naturalWidth) return;
        var size = Math.min(18, radius * 0.9);
        ctx.drawImage(image, x - size / 2, y - size / 2, size, size);
      }

      function render() {
        ctx.clearRect(0, 0, width, height);

        // 1. Subtle background dot grid
        var gridSize = 24 * camera.zoom;
        var startX = ((camera.x * camera.zoom + width / 2) % gridSize) - gridSize;
        var startY = ((camera.y * camera.zoom + height / 2) % gridSize) - gridSize;

        ctx.fillStyle = 'rgba(70, 60, 48, 0.42)';
        for (var gx = startX; gx < width + gridSize; gx += gridSize) {
          for (var gy = startY; gy < height + gridSize; gy += gridSize) {
            ctx.fillRect(gx - 0.75, gy - 0.75, 1.5, 1.5);
          }
        }

        var connectedSet = new Set();
        var highlightedEdgeIds = new Set();

        function parseNameList(val) {
          var list = [];
          if (Array.isArray(val)) {
            list = val;
          } else if (typeof val === 'string' && val.trim()) {
            try {
              var parsed = JSON.parse(val);
              list = Array.isArray(parsed) ? parsed : val.split(/[,;\\n]+/);
            } catch (err) {
              list = val.split(/[,;\\n]+/);
            }
          }
          var set = new Set();
          for (var k = 0; k < list.length; k++) {
            var cleaned = String(list[k] || '').trim().toLowerCase();
            if (cleaned) set.add(cleaned);
          }
          return set;
        }

        var activeFocusId = selectedId || hoveredNodeId;
        if (activeFocusId) {
          connectedSet.add(activeFocusId);
          for (var eIdx = 0; eIdx < edges.length; eIdx++) {
            var e = edges[eIdx];
            if (e.source === activeFocusId) {
              connectedSet.add(e.target);
              highlightedEdgeIds.add(e.id);
            } else if (e.target === activeFocusId) {
              connectedSet.add(e.source);
              highlightedEdgeIds.add(e.id);
            }
          }

          var selectedNodeObj = nodeMap[activeFocusId];
          if (selectedNodeObj && selectedNodeObj.type === 'event' && selectedNodeObj.raw) {
            var eventItemNames = parseNameList(selectedNodeObj.raw.itemsInvolved);
            var eventFactionNames = parseNameList(selectedNodeObj.raw.factionsInvolved);
            if (eventItemNames.size > 0 || eventFactionNames.size > 0) {
              var participantIds = new Set();
              connectedSet.forEach(function(nid) {
                var neighbor = nodeMap[nid];
                if (neighbor && neighbor.type === 'character') {
                  participantIds.add(nid);
                }
              });

              for (var rIdx = 0; rIdx < edges.length; rIdx++) {
                var relEdge = edges[rIdx];
                var srcIsChar = participantIds.has(relEdge.source);
                var tgtIsChar = participantIds.has(relEdge.target);
                if (!srcIsChar && !tgtIsChar) continue;

                var otherId = srcIsChar ? relEdge.target : relEdge.source;
                var otherNode = nodeMap[otherId];
                if (!otherNode) continue;
                var otherNameLower = String(otherNode.name || '').trim().toLowerCase();

                if (
                  (otherNode.type === 'item' && eventItemNames.has(otherNameLower)) ||
                  (otherNode.type === 'faction' && eventFactionNames.has(otherNameLower))
                ) {
                  connectedSet.add(otherId);
                  highlightedEdgeIds.add(relEdge.id);
                }
              }
            }
          }
        }

        // 2. Render Edges
        for (var i = 0; i < edges.length; i++) {
          var edge = edges[i];
          var src = nodeMap[edge.source];
          var tgt = nodeMap[edge.target];
          if (!src || !tgt) continue;

          if (currentFilter && (src.type !== currentFilter && tgt.type !== currentFilter)) {
            continue;
          }

          var isEdgeConnected = activeFocusId && highlightedEdgeIds.has(edge.id);
          var isDimmed = selectedId && !isEdgeConnected;

          var p1 = worldToScreen(src.x, src.y);
          var p2 = worldToScreen(tgt.x, tgt.y);

          var tonePalette = TONE_COLORS[edge.tone] || TONE_COLORS.loyalty;

          ctx.save();
          ctx.globalAlpha = isDimmed ? 0.14 : 1.0;

          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.strokeStyle = isEdgeConnected ? tonePalette.active : tonePalette.muted;
          ctx.lineWidth = isEdgeConnected ? 2.2 : 1.35;

          if (edge.type === 'dashed') {
            ctx.setLineDash([4 * camera.zoom, 4 * camera.zoom]);
          } else {
            ctx.setLineDash([]);
          }
          ctx.stroke();
          ctx.setLineDash([]);

          var angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
          var tgtCfg = TYPE_CONFIG[tgt.type] || TYPE_CONFIG.character;
          var tgtRadius = tgtCfg.radius * camera.zoom + 4;
          var arrowX = p2.x - tgtRadius * Math.cos(angle);
          var arrowY = p2.y - tgtRadius * Math.sin(angle);
          var arrowLen = Math.max(6 * camera.zoom, 7);

          ctx.beginPath();
          ctx.moveTo(arrowX, arrowY);
          ctx.lineTo(
            arrowX - arrowLen * Math.cos(angle - Math.PI / 6),
            arrowY - arrowLen * Math.sin(angle - Math.PI / 6)
          );
          ctx.lineTo(
            arrowX - arrowLen * Math.cos(angle + Math.PI / 6),
            arrowY - arrowLen * Math.sin(angle + Math.PI / 6)
          );
          ctx.closePath();
          ctx.fillStyle = isEdgeConnected ? tonePalette.active : tonePalette.arrow;
          ctx.fill();

          if (edge.label && activeFocusId && isEdgeConnected) {
            var midX = (p1.x + p2.x) / 2;
            var midY = (p1.y + p2.y) / 2;
            var labelText = edge.label;
            var fontSize = Math.max(9.5, Math.min(12, 10.5 * camera.zoom));
            ctx.font = 'italic 500 ' + fontSize + 'px "Noto Serif", Georgia, serif';
            var textWidth = ctx.measureText(labelText).width;

            ctx.fillStyle = 'rgba(18, 16, 13, 0.9)';
            ctx.fillRect(midX - textWidth / 2 - 6, midY - fontSize * 0.78, textWidth + 12, fontSize * 1.56);

            ctx.fillStyle = '#f3c76f';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(labelText, midX, midY);
          }

          ctx.restore();
        }

        // 3. Render Nodes
        for (var j = 0; j < nodes.length; j++) {
          var node = nodes[j];
          var cfg = TYPE_CONFIG[node.type] || TYPE_CONFIG.character;
          var isNodeSelected = selectedId === node.id;
          var isNodeHovered = hoveredNodeId === node.id;
          var isNodeDimmed = selectedId && !connectedSet.has(node.id);

          if (currentFilter && node.type !== currentFilter) {
            continue;
          }

          var pos = worldToScreen(node.x, node.y);
          var r = cfg.radius * camera.zoom;

          ctx.save();
          ctx.globalAlpha = isNodeDimmed ? 0.22 : 1.0;

          if (isNodeSelected || isNodeHovered) {
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, r + (isNodeSelected ? 9 : 6) * camera.zoom, 0, Math.PI * 2);
            ctx.fillStyle = cfg.glow;
            ctx.fill();

            if (isNodeSelected) {
              ctx.beginPath();
              ctx.arc(pos.x, pos.y, r + 6 * camera.zoom, 0, Math.PI * 2);
              ctx.strokeStyle = cfg.color;
              ctx.lineWidth = 1.2;
              ctx.setLineDash([3, 3]);
              ctx.stroke();
              ctx.setLineDash([]);
            }
          }

          drawShape(cfg.shape, pos.x, pos.y, r, cfg.color, isNodeSelected, isNodeHovered);
          drawTypeIcon(node.type, pos.x, pos.y, r);

          var lblFontSize = Math.max(10.5, Math.min(14, 11.5 * camera.zoom));
          ctx.font = (isNodeSelected ? 'bold ' : '500 ') + lblFontSize + 'px "Noto Serif", Georgia, serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';

          var nameWidth = ctx.measureText(node.name).width;
          var pillY = pos.y + r + 6 * camera.zoom;
          ctx.fillStyle = 'rgba(18, 16, 13, 0.85)';
          ctx.fillRect(pos.x - nameWidth / 2 - 5, pillY - 2, nameWidth + 10, lblFontSize + 4);

          ctx.fillStyle = isNodeSelected ? '#f5d179' : '#e0d8cc';
          ctx.fillText(node.name, pos.x, pillY);

          ctx.restore();
        }

        if (nodes.length === 0) {
          ctx.save();
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#6e6150';
          ctx.font = '28px serif';
          ctx.fillText('◈', width / 2, height / 2 - 20);
          ctx.font = '14px "Noto Serif", Georgia, serif';
          ctx.fillStyle = '#a89c8a';
          ctx.fillText('Chưa có thực thể nào trong đồ thị', width / 2, height / 2 + 18);
          ctx.restore();
        }
      }

      function tick() {
        if (isPhysicsActive) {
          updatePhysics();
        }
        render();
        requestAnimationFrame(tick);
      }

      function getTouchDistance(t1, t2) {
        return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      }

      function getEventCoords(e) {
        var cx = typeof e.clientX === 'number'
          ? e.clientX
          : (e.touches && e.touches[0] && typeof e.touches[0].clientX === 'number' ? e.touches[0].clientX : 0);
        var cy = typeof e.clientY === 'number'
          ? e.clientY
          : (e.touches && e.touches[0] && typeof e.touches[0].clientY === 'number' ? e.touches[0].clientY : 0);
        return { x: cx, y: cy };
      }

      function handlePointerDown(e) {
        var coords = getEventCoords(e);
        var clientX = coords.x;
        var clientY = coords.y;

        if (e.touches && e.touches.length === 2) {
          initialPinchDistance = getTouchDistance(e.touches[0], e.touches[1]);
          initialPinchZoom = camera.zoom;
          hasPointerMoved = true;
          return;
        }

        hasPointerMoved = false;
        startPointer = { x: clientX, y: clientY };
        lastPointer = { x: clientX, y: clientY };

        var hitNode = getNodeAt(clientX, clientY);
        if (hitNode) {
          isDraggingNode = true;
          draggedNode = hitNode;
          canvas.classList.add('dragging');
          wakePhysics();
        } else {
          isPanning = true;
          canvas.classList.add('dragging');
        }
      }

      function handlePointerMove(e) {
        if (e.touches && e.touches.length === 2) {
          if (initialPinchDistance) {
            var newDist = getTouchDistance(e.touches[0], e.touches[1]);
            var scale = newDist / initialPinchDistance;
            camera.zoom = Math.max(camera.minZoom, Math.min(camera.maxZoom, initialPinchZoom * scale));
          }
          return;
        }

        var moveCoords = getEventCoords(e);
        var clientX = moveCoords.x;
        var clientY = moveCoords.y;

        if (!isDraggingNode && !isPanning) {
          var hit = getNodeAt(clientX, clientY);
          hoveredNodeId = hit ? hit.id : null;
          canvas.classList.toggle('hovering', Boolean(hit));
          return;
        }

        var dx = clientX - lastPointer.x;
        var dy = clientY - lastPointer.y;
        var totalDist = Math.hypot(clientX - startPointer.x, clientY - startPointer.y);

        if (totalDist > 5) {
          hasPointerMoved = true;
        }

        if (isDraggingNode && draggedNode) {
          var worldPos = screenToWorld(clientX, clientY);
          draggedNode.x = worldPos.x;
          draggedNode.y = worldPos.y;
          draggedNode.vx = 0;
          draggedNode.vy = 0;
          wakePhysics();
        } else if (isPanning) {
          camera.x += dx / camera.zoom;
          camera.y += dy / camera.zoom;
        }

        lastPointer = { x: clientX, y: clientY };
      }

      function handlePointerUp(e) {
        if (e.touches && e.touches.length > 0) return;

        if (!hasPointerMoved) {
          if (draggedNode) {
            selectedId = draggedNode.id;
            sendToApp({
              type: 'NODE_CLICK',
              nodeId: draggedNode.id,
              node: draggedNode.raw || draggedNode
            });
          } else if (isPanning) {
            selectedId = null;
            sendToApp({ type: 'CANVAS_CLICK' });
          }
        } else if (isDraggingNode && draggedNode) {
          sendToApp({
            type: 'NODE_DRAG_END',
            nodeId: draggedNode.id,
            x: Math.round(draggedNode.x),
            y: Math.round(draggedNode.y)
          });
        }

        isDraggingNode = false;
        draggedNode = null;
        isPanning = false;
        initialPinchDistance = null;
        canvas.classList.remove('dragging');
      }

      canvas.addEventListener('wheel', function(e) {
        e.preventDefault();
        var zoomFactor = e.deltaY < 0 ? 1.12 : 0.88;
        camera.zoom = Math.max(camera.minZoom, Math.min(camera.maxZoom, camera.zoom * zoomFactor));
      }, { passive: false });

      canvas.addEventListener('dblclick', function() {
        camera.x = 0;
        camera.y = 0;
        camera.zoom = 1.0;
      });

      canvas.addEventListener('mousedown', handlePointerDown);
      window.addEventListener('mousemove', handlePointerMove);
      window.addEventListener('mouseup', handlePointerUp);

      canvas.addEventListener('touchstart', handlePointerDown, { passive: true });
      window.addEventListener('touchmove', handlePointerMove, { passive: true });
      window.addEventListener('touchend', handlePointerUp, { passive: true });

      function handleIncomingMessage(event) {
        try {
          var data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
          if (!data || !data.type) return;

          switch (data.type) {
            case 'REQUEST_READY':
              sendToApp({ type: 'READY' });
              break;
            case 'SELECT_NODE':
              selectedId = data.nodeId || null;
              break;
            case 'SET_FILTER':
              currentFilter = data.filter || null;
              break;
            case 'ZOOM_IN':
              camera.zoom = Math.min(camera.maxZoom, camera.zoom * 1.2);
              break;
            case 'ZOOM_OUT':
              camera.zoom = Math.max(camera.minZoom, camera.zoom * 0.83);
              break;
            case 'RESET_VIEW':
              camera.x = 0;
              camera.y = 0;
              camera.zoom = 1.0;
              wakePhysics();
              break;
            case 'FOCUS_RELATION':
              focusRelation(data.sourceId, data.targetId);
              break;
            case 'FOCUS_NODE':
              focusNode(data.nodeId);
              break;
            case 'UPDATE_DATA':
              if (data.nodes) initNodes(data.nodes);
              if (data.edges || data.links) initEdges(data.edges || data.links);
              wakePhysics();
              break;
          }
        } catch (err) {}
      }

      window.addEventListener('message', handleIncomingMessage);
      window.addEventListener('resize', resize);
      resize();
      initNodes(initialNodes);
      initEdges(initialEdges);
      wakePhysics();
      sendToApp({ type: 'READY' });
      requestAnimationFrame(tick);
    })();
  </script>
</body>
</html>`;
}
