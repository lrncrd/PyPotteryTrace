// Segmentation Manager - Handles SAM2 segmentation interactions

class SegmentationManager {
    constructor() {
        this.points = [];
        this.labels = [];
        this.boxStart = null;
        this.boxEnd = null;
        this.currentMask = null;
        this.previewContours = null;
        this.isDrawingBox = false;
        
        // Manual polygon mode
        this.polygonVertices = [];
        this.isPolygonClosed = false;
        this.isManualMask = false;  // Flag to indicate this is a manual mask (no dilation)
        
        // Polygon editing mode
        this.isEditingPolygon = false;
        this.selectedVertexIndex = -1;
        this.isDraggingVertex = false;
        this.vertexHitRadius = 10;  // Pixels radius to detect vertex click
        this.originalContour = null;  // Store original contour for re-simplification

        // Lume: the opening of a handle, one ring of [x, y] per opening, inside the outline
        this.previewHoles = [];
        this.polygonHoles = [];  // The rings while they are edited (selectedRing: -1 = outline, k = polygonHoles[k])
        this.selectedRing = -1;
        this.backupPreviewHoles = null;

        this.init();
    }

    init() {
        this.setupCanvasInteraction();
        this.setupPolygonControls();
        this.setupEditMaskButton();
        this.setupPolygonEditControls();
        this.setupUndoButton();
        this.setupLumeControls();
        this.setupSuggestions();
    }

    // ---------------------------------------------------------------------------------------------
    // Lume (the opening of a handle)
    // ---------------------------------------------------------------------------------------------

    setupLumeControls() {
        const on = (id, fn) => {
            const btn = document.getElementById(id);
            if (btn) btn.addEventListener('click', fn);
        };
        on('lume-detect-btn', () => this.detectLume());
        on('lume-pick-btn', () => {
            if (!window.app) return;
            window.app.setMode(window.app.currentMode === 'lume' ? 'point' : 'lume');
        });
        on('lume-add-btn', () => this.addLumeOval());
        on('lume-clear-btn', () => this.clearLume());

        const category = document.getElementById('category-select');
        if (category) {
            category.addEventListener('change', () => {
                this.refreshLumeUI();
                if (this.lumeWanted() && this.previewContours && this.previewHoles.length === 0 && !this.lumeTried) {
                    this.detectLume(true);
                }
            });
        }
    }

    lumeWanted() {
        const category = document.getElementById('category-select');
        return !!category && category.value === 'Handle';
    }

    // The outline of the element being built: the edited polygon, else the largest contour of the mask
    getOuterRing() {
        if (this.isEditingPolygon) return this.polygonVertices;
        if (!this.previewContours || this.previewContours.length === 0) return null;
        return this.previewContours.reduce((a, b) => this.calculatePolygonArea(b) > this.calculatePolygonArea(a) ? b : a);
    }

    refreshLumeUI() {
        const panel = document.getElementById('lume-controls');
        if (panel) panel.style.display = this.lumeWanted() ? 'block' : 'none';

        const hasMask = !!this.previewContours && !this.isEditingPolygon;
        ['lume-detect-btn', 'lume-pick-btn', 'lume-add-btn'].forEach(id => {
            const btn = document.getElementById(id);
            if (btn) btn.disabled = !hasMask;
        });
        const clearBtn = document.getElementById('lume-clear-btn');
        if (clearBtn) clearBtn.disabled = !hasMask || this.previewHoles.length === 0;

        const pickBtn = document.getElementById('lume-pick-btn');
        if (pickBtn) pickBtn.classList.toggle('active', !!window.app && window.app.currentMode === 'lume');

        const status = document.getElementById('lume-status');
        if (status) {
            const n = this.previewHoles.length;
            status.textContent = n === 0 ? 'none' : (n === 1 ? '1 opening' : `${n} openings`);
        }
    }

    // Called when a new mask is shown: the openings the mask leaves out are the lume; if there are none, look
    // for them in the drawing
    onNewMask(holes) {
        this.previewHoles = (holes || []).map(r => r.map(p => [p[0], p[1]]));
        this.lumeTried = this.previewHoles.length > 0;
        this.refreshLumeUI();
        if (this.lumeWanted() && this.previewHoles.length === 0) {
            this.detectLume(true);
        }
        this.showCategoryMenu();
    }

    // ------------------------------------------------------------------
    // Category menu: next to the new segment, one click gives it its category and adds it
    // ------------------------------------------------------------------

    showCategoryMenu() {
        this.hideCategoryMenu();
        const ring = this.getOuterRing();
        const select = document.getElementById('category-select');
        const cm = window.canvasManager;
        if (!ring || !ring.length || !select || !cm || this.isEditingPolygon) return;
        const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
        const rect = cm.canvas.getBoundingClientRect();
        const corner = cm.imageToCanvas(Math.max(...xs), Math.min(...ys));
        const menu = document.createElement('div');
        menu.className = 'svg-context-menu seg-category-menu';
        menu.innerHTML = '<div class="svg-context-menu-header">Category</div>' + [...select.options].map(o => `
            <button class="svg-context-menu-item${o.value === select.value ? ' active' : ''}" data-category="${o.value}">
                <span class="menu-left"><span class="seg-category-dot" style="background: ${CanvasManager.categoryColors(o.value).stroke}"></span><span>${o.textContent.trim()}</span></span>
                ${o.value === 'Handle' ? '<span class="menu-badge">opening</span>' : ''}
            </button>`).join('');
        document.body.appendChild(menu);
        // to the right of the segment, kept inside the window
        const x = rect.left + corner.x * rect.width / cm.canvas.width + 12;
        const y = rect.top + corner.y * rect.height / cm.canvas.height;
        menu.style.left = Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8)) + 'px';
        menu.style.top = Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8)) + 'px';
        menu.addEventListener('mousedown', e => e.stopPropagation());
        menu.addEventListener('click', e => {
            const btn = e.target.closest('[data-category]');
            if (btn) this.pickCategory(btn.dataset.category);
        });
        this.categoryMenu = menu;
    }

    hideCategoryMenu() {
        if (this.categoryMenu) this.categoryMenu.remove();
        this.categoryMenu = null;
    }

    // A handle is not added at once: its opening is checked first, then Add Segment
    async pickCategory(category) {
        this.hideCategoryMenu();
        const select = document.getElementById('category-select');
        select.value = category;
        select.dispatchEvent(new Event('change'));
        if (category === 'Handle') {
            if (window.app) window.app.showNotification('Check the opening of the handle, then Add Segment', 'info');
            return;
        }
        if (window.app) await window.app.addCurrentSegment();
    }

    // ------------------------------------------------------------------
    // Suggestions: the shapes the lines of the drawing close, found without SAM
    // ------------------------------------------------------------------

    setupSuggestions() {
        this.candidates = [];
        const btn = document.getElementById('suggest-segments-btn');
        if (btn) btn.addEventListener('click', () => this.candidates.length ? this.clearCandidates() : this.suggestSegments());
        // the menu closes on any click outside it, on Esc and when the view moves
        document.addEventListener('mousedown', () => this.hideCategoryMenu());
        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape') return;
            if (this.categoryMenu) this.hideCategoryMenu();
            else if (this.candidates.length) this.clearCandidates();
        });
        const canvas = document.getElementById('main-canvas');
        if (canvas) canvas.addEventListener('wheel', () => this.hideCategoryMenu(), { passive: true });
    }

    async suggestSegments() {
        if (!window.app || !window.app.sessionId) return;
        const btn = document.getElementById('suggest-segments-btn');
        if (btn) btn.disabled = true;
        try {
            const res = await fetch('/api/suggest_segments', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ session_id: window.app.sessionId, exclude: window.app.segments.flatMap(s => s.contours || []) })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || res.statusText);
            this.candidates = data.candidates || [];
            window.app.showNotification(this.candidates.length
                ? `${this.candidates.length} shape${this.candidates.length > 1 ? 's' : ''} found: click one to use it (Esc hides them)`
                : 'No new closed shapes found', this.candidates.length ? 'info' : 'warning');
        } catch (e) {
            window.app.showNotification('Suggestion failed: ' + e.message, 'error');
        } finally {
            if (btn) btn.disabled = false;
            this.updateSuggestButton();
            if (window.canvasManager) window.canvasManager.redraw();
        }
    }

    clearCandidates() {
        this.candidates = [];
        this.updateSuggestButton();
        if (window.canvasManager) window.canvasManager.redraw();
    }

    updateSuggestButton() {
        const btn = document.getElementById('suggest-segments-btn');
        if (btn) btn.innerHTML = this.candidates.length ? '<i class="bi bi-eye-slash"></i> Hide suggestions' : '<i class="bi bi-magic"></i> Suggest segments';
    }

    // The smallest suggested shape under the point
    candidateAt(x, y) {
        const inside = ring => {
            let c = false;
            for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                const [xi, yi] = ring[i], [xj, yj] = ring[j];
                if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
            }
            return c;
        };
        const hits = this.candidates.filter(c => inside(c.contour));
        return hits.sort((a, b) => Math.abs(this.calculatePolygonArea(a.contour)) - Math.abs(this.calculatePolygonArea(b.contour)))[0] || null;
    }

    // A suggested shape becomes the preview, as a closed polygon does, with its category chosen
    useCandidate(c) {
        window.app.clearPreview();
        this.candidates = this.candidates.filter(x => x !== c);
        this.updateSuggestButton();
        const ring = c.contour.map(p => [p[0], p[1]]);
        this.previewContours = [ring];
        this.currentMask = { type: 'polygon', vertices: ring, isManual: true };
        this.isManualMask = true;  // (no dilation: the outline is already on the line)
        const select = document.getElementById('category-select');
        if (select) select.value = c.category;
        this.onNewMask(c.holes);
        if (select) select.dispatchEvent(new Event('change'));  // (name and opening controls)
        document.getElementById('add-segment-btn').disabled = false;
        document.getElementById('clear-preview-btn').disabled = false;
        window.canvasManager.redraw();
    }

    drawCandidates(cm) {
        const ctx = cm.ctx;
        ctx.save();
        ctx.translate(cm.offsetX, cm.offsetY);
        ctx.scale(cm.scale, cm.scale);
        ctx.lineWidth = 2 / cm.scale;
        ctx.setLineDash([8 / cm.scale, 5 / cm.scale]);
        ctx.font = `${13 / cm.scale}px sans-serif`;
        for (const c of this.candidates) {
            const color = CanvasManager.categoryColors(c.category).stroke;
            ctx.strokeStyle = color;
            ctx.beginPath();
            c.contour.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
            ctx.closePath();
            ctx.stroke();
            const top = c.contour.reduce((a, p) => (p[1] < a[1] ? p : a));
            const label = c.category === 'Prospectus' ? 'Prospect?' : `${c.category.replace('_', ' ')}?`;
            ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
            const w = ctx.measureText(label).width;
            ctx.fillRect(top[0] - 2 / cm.scale, top[1] - 18 / cm.scale, w + 4 / cm.scale, 16 / cm.scale);
            ctx.fillStyle = color;
            ctx.fillText(label, top[0], top[1] - 5 / cm.scale);
        }
        ctx.restore();
    }

    async detectLume(silent = false) {
        if (this.isEditingPolygon) return;
        const outer = this.getOuterRing();
        if (!outer || !window.app || !window.app.sessionId) return;
        this.lumeTried = true;

        try {
            const response = await fetch('/api/detect_lume', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ session_id: window.app.sessionId, outer: outer })
            });
            const data = await response.json();
            if (!data.success) throw new Error(data.error || 'Opening detection failed');

            // The mask may have changed while the request was out
            if (this.isEditingPolygon || this.getOuterRing() !== outer) return;
            this.previewHoles = data.holes;
            this.refreshLumeUI();
            if (window.canvasManager) window.canvasManager.redraw();

            if (!silent || data.holes.length > 0) {
                window.app.showNotification(
                    data.holes.length > 0
                        ? `Found (${data.holes.length === 1 ? '1 opening' : data.holes.length + ' openings'}). Edit Mask to adjust it.`
                        : 'No opening found. Try "Click it" inside the opening, or "Add oval".',
                    data.holes.length > 0 ? 'success' : 'info'
                );
            }
        } catch (error) {
            console.error('Lume detection error:', error);
            if (window.app) window.app.showNotification('Opening detection failed: ' + error.message, 'error');
        }
    }

    async pickLumeAt(x, y) {
        const outer = this.getOuterRing();
        if (!outer) {
            window.app.showNotification('Segment the handle first', 'warning');
            return;
        }

        try {
            const response = await fetch('/api/segment_lume', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ session_id: window.app.sessionId, outer: outer, point: [x, y] })
            });
            const data = await response.json();
            if (!data.success) throw new Error(data.error || 'Could not outline the opening');

            this.previewHoles.push(data.hole);
            this.refreshLumeUI();
            window.app.setMode('point');
            if (window.canvasManager) window.canvasManager.redraw();
            window.app.showNotification('Opening added. Edit Mask to adjust it.', 'success');
        } catch (error) {
            window.app.showNotification(error.message, 'warning');
        }
    }

    // An oval in the middle of the outline, to be reshaped in Edit Mask
    addLumeOval() {
        const outer = this.getOuterRing();
        if (!outer) return;

        const xs = outer.map(p => p[0]), ys = outer.map(p => p[1]);
        const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
        const rx = (Math.max(...xs) - Math.min(...xs)) * 0.18, ry = (Math.max(...ys) - Math.min(...ys)) * 0.18;
        const ring = [];
        for (let i = 0; i < 16; i++) {
            const a = (2 * Math.PI * i) / 16;
            ring.push([Math.round(cx + rx * Math.cos(a)), Math.round(cy + ry * Math.sin(a))]);
        }
        this.previewHoles.push(ring);
        this.refreshLumeUI();
        if (window.canvasManager) window.canvasManager.redraw();
    }

    clearLume() {
        this.previewHoles = [];
        this.lumeTried = true;  // Removed on purpose: do not look for it again
        this.refreshLumeUI();
        if (window.canvasManager) window.canvasManager.redraw();
    }

    // The rings to send with the segment (null: not a handle, nothing to say about openings)
    lumeForSegment(category) {
        return category === 'Handle' ? this.previewHoles.map(r => r.map(p => [p[0], p[1]])) : null;
    }

    ringAt(ring) {
        return ring < 0 ? this.polygonVertices : this.polygonHoles[ring];
    }
    
    setupEditMaskButton() {
        const editMaskBtn = document.getElementById('edit-mask-btn');
        if (editMaskBtn) {
            editMaskBtn.addEventListener('click', () => {
                this.convertMaskToEditablePolygon();
            });
        }
    }
    
    setupUndoButton() {
        const undoBtn = document.getElementById('undo-btn');
        if (undoBtn) {
            undoBtn.addEventListener('click', () => this.undoLast());
        }
    }

    // Undo the last thing placed for the mask being built: the last polygon vertex
    // (Manual Polygon mode) or the last positive/negative point (Point mode).
    undoLast() {
        if (this.isEditingPolygon) return;

        if (window.app && window.app.currentMode === 'polygon' && !this.isPolygonClosed && this.polygonVertices.length > 0) {
            this.removeLastPolygonPoint();
            return;
        }

        if (this.points.length === 0) return;
        this.points.pop();
        this.labels.pop();

        if (this.points.length === 0) {
            if (window.app) window.app.clearPreview();
        } else {
            if (window.canvasManager) window.canvasManager.redraw();
            this.segmentWithPoints();
        }
        this.updateUndoButton();
    }

    updateUndoButton() {
        const undoBtn = document.getElementById('undo-btn');
        if (undoBtn) undoBtn.disabled = this.points.length === 0;
    }

    setupPolygonEditControls() {
        // Simplification slider - live real-time interaction
        const simplifySlider = document.getElementById('simplify-slider');
        const simplifyValue = document.getElementById('simplify-value');
        if (simplifySlider && simplifyValue) {
            simplifySlider.addEventListener('input', (e) => {
                simplifyValue.textContent = e.target.value;
                this.applySimplification(true);  // true = live mode, no toast spam
            });
        }
        
        // Cancel editing button
        const cancelEditBtn = document.getElementById('cancel-edit-btn');
        if (cancelEditBtn) {
            cancelEditBtn.addEventListener('click', () => {
                this.cancelEditing();
            });
        }
        
        // Finish editing button
        const finishEditBtn = document.getElementById('finish-edit-btn');
        if (finishEditBtn) {
            finishEditBtn.addEventListener('click', () => {
                this.finishEditing();
            });
        }
    }
    
    applySimplification(isLive = false) {
        const slider = document.getElementById('simplify-slider');
        const epsilon = slider ? parseFloat(slider.value) : 15.0;
        
        // Use original contour if available, otherwise current vertices
        const sourceContour = this.originalContour || this.polygonVertices;
        
        if (!sourceContour || sourceContour.length < 4) {
            if (!isLive && window.app) {
                window.app.showNotification('Not enough vertices to simplify (need at least 4)', 'warning');
            }
            return;
        }
        
        const originalCount = sourceContour.length;
        
        // Apply simplification from original contour
        let simplified = this.simplifyContour(sourceContour.slice(), epsilon);  // Use .slice() to clone
        
        // Ensure polygon stays closed (first and last point not duplicated)
        if (simplified.length > 1) {
            const first = simplified[0];
            const last = simplified[simplified.length - 1];
            if (Math.abs(first[0] - last[0]) < 1 && Math.abs(first[1] - last[1]) < 1) {
                simplified.pop();
            }
        }
        
        // Ensure we have at least 3 vertices
        if (simplified.length < 3) {
            if (!isLive && window.app) {
                window.app.showNotification('Simplification too aggressive - would result in less than 3 vertices', 'warning');
            }
            return;
        }
        
        this.polygonVertices = simplified.map(p => [p[0], p[1]]);  // Ensure clean copy
        this.previewContours = [this.polygonVertices.slice()];  // Update preview contours too
        this.updatePolygonControls();
        
        if (!isLive && window.app) {
            window.app.showNotification(`Simplified: ${originalCount} → ${this.polygonVertices.length} vertices (ε=${epsilon})`, 'info');
        }
        
        if (window.canvasManager) {
            window.canvasManager.redraw();
        }
    }
    
    convertMaskToEditablePolygon() {
        // Convert current SAM contours to editable polygon vertices
        if (!this.previewContours || this.previewContours.length === 0) {
            if (window.app) {
                window.app.showNotification('No mask to edit', 'warning');
            }
            return;
        }
        
        // Get the largest contour by AREA (not just point count)
        // This ensures we keep the main shape and discard small islands
        let largestContour = this.previewContours[0];
        let maxArea = this.calculatePolygonArea(largestContour);
        
        for (const contour of this.previewContours) {
            const area = this.calculatePolygonArea(contour);
            if (area > maxArea) {
                largestContour = contour;
                maxArea = area;
            }
        }
        
        // SAVE the original contour and mask for cancel/revert
        this.originalContour = largestContour.map(p => [p[0], p[1]]);
        this.backupPreviewContours = this.previewContours ? this.previewContours.map(c => c.map(p => [p[0], p[1]])) : null;
        this.backupCurrentMask = this.currentMask;
        this.backupPreviewHoles = this.previewHoles.map(r => r.map(p => [p[0], p[1]]));
        this.polygonHoles = this.previewHoles.map(r => r.map(p => [p[0], p[1]]));
        this.selectedRing = -1;
        
        // Get simplification value from slider (or use default)
        // Use HIGH epsilon by default = very few vertices (better to add than remove)
        const slider = document.getElementById('simplify-slider');
        const epsilon = slider ? parseFloat(slider.value) : 15.0;
        
        // Simplify the contour to reduce number of vertices (RDP algorithm)
        const simplified = this.simplifyContour(largestContour.slice(), epsilon);  // Use .slice() to clone
        
        // Convert to polygon vertices
        this.polygonVertices = simplified.map(p => [p[0], p[1]]);
        
        // Remove duplicate last point if it matches first
        if (this.polygonVertices.length > 1) {
            const first = this.polygonVertices[0];
            const last = this.polygonVertices[this.polygonVertices.length - 1];
            if (Math.abs(first[0] - last[0]) < 1 && Math.abs(first[1] - last[1]) < 1) {
                this.polygonVertices.pop();
            }
        }
        
        this.isPolygonClosed = true;
        this.isManualMask = true;  // Manual mask = no dilation in post-processing
        this.isEditingPolygon = true;
        
        // Replace preview contours with only the largest one
        this.previewContours = [this.polygonVertices.slice()];
        
        // Switch to polygon editing mode
        this.enterEditMode();
        
        const discardedCount = this.previewContours.length > 1 ? 
            ` (discarded ${this.previewContours.length - 1} smaller regions)` : '';
        
        if (window.app) {
            window.app.showNotification(
                `Mask converted to ${this.polygonVertices.length} vertices${discardedCount}. Adjust simplification slider to change.`, 
                'success'
            );
        }
        
        // Redraw
        if (window.canvasManager) {
            window.canvasManager.redraw();
        }
    }
    
    calculatePolygonArea(vertices) {
        // Shoelace formula to calculate polygon area
        if (!vertices || vertices.length < 3) return 0;
        
        let area = 0;
        const n = vertices.length;
        
        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            area += vertices[i][0] * vertices[j][1];
            area -= vertices[j][0] * vertices[i][1];
        }
        
        return Math.abs(area) / 2;
    }
    
    simplifyContour(contour, epsilon = 2.0) {
        // Ramer-Douglas-Peucker algorithm for contour simplification
        if (contour.length < 3) return contour;
        
        // Find the point with the maximum distance from line between first and last
        let maxDist = 0;
        let maxIndex = 0;
        
        const start = contour[0];
        const end = contour[contour.length - 1];
        
        for (let i = 1; i < contour.length - 1; i++) {
            const dist = this.perpendicularDistance(contour[i], start, end);
            if (dist > maxDist) {
                maxDist = dist;
                maxIndex = i;
            }
        }
        
        // If max distance is greater than epsilon, recursively simplify
        if (maxDist > epsilon) {
            const left = this.simplifyContour(contour.slice(0, maxIndex + 1), epsilon);
            const right = this.simplifyContour(contour.slice(maxIndex), epsilon);
            
            // Combine results (remove duplicate point at junction)
            return left.slice(0, -1).concat(right);
        } else {
            // Return just the endpoints
            return [start, end];
        }
    }
    
    perpendicularDistance(point, lineStart, lineEnd) {
        const dx = lineEnd[0] - lineStart[0];
        const dy = lineEnd[1] - lineStart[1];
        
        // Line length squared
        const lenSq = dx * dx + dy * dy;
        
        if (lenSq === 0) {
            // Line is a point
            return Math.sqrt((point[0] - lineStart[0]) ** 2 + (point[1] - lineStart[1]) ** 2);
        }
        
        // Calculate perpendicular distance
        const t = ((point[0] - lineStart[0]) * dx + (point[1] - lineStart[1]) * dy) / lenSq;
        
        let nearestX, nearestY;
        if (t < 0) {
            nearestX = lineStart[0];
            nearestY = lineStart[1];
        } else if (t > 1) {
            nearestX = lineEnd[0];
            nearestY = lineEnd[1];
        } else {
            nearestX = lineStart[0] + t * dx;
            nearestY = lineStart[1] + t * dy;
        }
        
        return Math.sqrt((point[0] - nearestX) ** 2 + (point[1] - nearestY) ** 2);
    }
    
    setEditModeLock(locked) {
        // 1. Add Segment, Edit Mask, Clear Preview buttons in sidebar
        const addSegBtn = document.getElementById('add-segment-btn');
        if (addSegBtn) addSegBtn.disabled = locked ? true : (!this.previewContours);
        
        const editMaskBtn = document.getElementById('edit-mask-btn');
        if (editMaskBtn) editMaskBtn.disabled = locked ? true : (!this.previewContours);
        
        const clearPreviewBtn = document.getElementById('clear-preview-btn');
        if (clearPreviewBtn) clearPreviewBtn.disabled = locked ? true : (!this.previewContours);

        this.refreshLumeUI();

        // 2. Mode buttons in sidebar (Point, Box, Rotation Center)
        document.querySelectorAll('.mode-btn').forEach(btn => {
            if (btn.dataset.mode !== 'polygon') {
                btn.disabled = locked;
                btn.classList.toggle('disabled-by-edit', locked);
            }
        });

        // 3. Tab buttons at top
        document.querySelectorAll('.tab-button').forEach(btn => {
            if (btn.dataset.tab !== 'segmentation-tab') {
                btn.style.opacity = locked ? '0.5' : '';
            }
        });

        // 4. Bottom image navigation grid
        const imageGridContainer = document.getElementById('image-navigation-grid');
        if (imageGridContainer) {
            imageGridContainer.style.opacity = locked ? '0.45' : '';
            imageGridContainer.style.pointerEvents = locked ? 'none' : '';
        }
    }

    enterEditMode() {
        this.isEditingPolygon = true;
        
        // Show polygon controls
        const polygonControls = document.getElementById('polygon-controls');
        if (polygonControls) {
            polygonControls.style.display = 'block';
        }
        
        // Show edit controls, hide draw controls
        const drawControls = document.getElementById('polygon-draw-controls');
        const editControls = document.getElementById('polygon-edit-controls');
        const instructions = document.getElementById('polygon-mode-instructions');
        
        if (drawControls) drawControls.style.display = 'none';
        if (editControls) editControls.style.display = 'block';
        if (instructions) {
            instructions.innerHTML = '<strong>Edit Mode:</strong> Drag vertices to move. Click on edge to add vertex. Right-click to delete.';
        }
        
        // Update counter
        this.updatePolygonControls();
        
        // Set app mode to polygon
        if (window.app) {
            window.app.setMode('polygon');
        }

        // Apply editing locks so user is not stuck in a limbo
        this.setEditModeLock(true);
    }
    
    cancelEditing() {
        if (!this.isEditingPolygon) return;
        
        console.log('Canceling polygon editing, reverting to original mask/contours');
        this.isEditingPolygon = false;
        
        // Restore backup preview contours and mask
        if (this.backupPreviewContours) {
            this.previewContours = this.backupPreviewContours.map(c => c.slice());
        }
        if (this.backupCurrentMask) {
            this.currentMask = this.backupCurrentMask;
        }
        if (this.originalContour) {
            this.polygonVertices = this.originalContour.map(p => [p[0], p[1]]);
        }
        if (this.backupPreviewHoles) {
            this.previewHoles = this.backupPreviewHoles.map(r => r.map(p => [p[0], p[1]]));
        }
        this.polygonHoles = [];
        this.refreshLumeUI();

        // Hide edit controls, show draw controls
        const drawControls = document.getElementById('polygon-draw-controls');
        const editControls = document.getElementById('polygon-edit-controls');
        const instructions = document.getElementById('polygon-mode-instructions');
        
        if (drawControls) drawControls.style.display = 'block';
        if (editControls) editControls.style.display = 'none';
        if (instructions) {
            instructions.textContent = 'Click to add vertices. Double-click or press Enter to close polygon.';
        }
        
        // Release editing lock
        this.setEditModeLock(false);
        
        if (window.app) {
            window.app.showNotification('Mask editing canceled. Reverted to previous shape.', 'info');
        }
        
        if (window.canvasManager) {
            window.canvasManager.redraw();
        }
    }

    finishEditing() {
        this.isEditingPolygon = false;
        
        // Update the mask from edited vertices
        this.currentMask = this.createMaskFromPolygon();
        this.previewContours = [this.polygonVertices.slice()];
        this.previewHoles = this.polygonHoles.map(r => r.map(p => [p[0], p[1]]));
        this.polygonHoles = [];
        this.selectedRing = -1;

        // Hide edit controls, show draw controls
        const drawControls = document.getElementById('polygon-draw-controls');
        const editControls = document.getElementById('polygon-edit-controls');
        const instructions = document.getElementById('polygon-mode-instructions');

        if (drawControls) drawControls.style.display = 'block';
        if (editControls) editControls.style.display = 'none';
        if (instructions) {
            instructions.textContent = 'Click to add vertices. Double-click or press Enter to close polygon.';
        }

        // Release editing lock
        this.setEditModeLock(false);
        this.refreshLumeUI();

        // Enable add segment button
        const addSegBtn = document.getElementById('add-segment-btn');
        if (addSegBtn) addSegBtn.disabled = false;
        const editMaskBtn = document.getElementById('edit-mask-btn');
        if (editMaskBtn) editMaskBtn.disabled = false;
        const clearPreviewBtn = document.getElementById('clear-preview-btn');
        if (clearPreviewBtn) clearPreviewBtn.disabled = false;
        
        if (window.app) {
            window.app.showNotification('Polygon editing complete! Click "Add Segment" to confirm.', 'success');
        }
        
        if (window.canvasManager) {
            window.canvasManager.redraw();
        }
    }
    
    // Handle vertex interaction during edit mode
    handleEditModeClick(x, y, event) {
        const coords = { x, y };

        // Check if clicking on a vertex (of the outline or of the lume)
        const hit = this.findVertexAtPosition(coords.x, coords.y);

        if (event.button === 2) {  // Right click - delete vertex
            if (hit && this.ringAt(hit.ring).length > 3) {
                this.ringAt(hit.ring).splice(hit.index, 1);
                this.updatePolygonControls();
                if (window.canvasManager) window.canvasManager.redraw();
                return true;
            }
        } else if (hit) {
            // Select vertex for dragging
            this.selectedRing = hit.ring;
            this.selectedVertexIndex = hit.index;
            this.isDraggingVertex = true;
            return true;
        } else {
            // Check if clicking on an edge to add a new vertex
            const edgeInfo = this.findEdgeAtPosition(coords.x, coords.y);
            if (edgeInfo) {
                // Insert new vertex at click position
                this.ringAt(edgeInfo.ring).splice(edgeInfo.insertIndex, 0, [coords.x, coords.y]);

                // IMMEDIATELY start dragging the new vertex (click-and-drag behavior)
                this.selectedRing = edgeInfo.ring;
                this.selectedVertexIndex = edgeInfo.insertIndex;
                this.isDraggingVertex = true;
                
                this.updatePolygonControls();
                if (window.canvasManager) window.canvasManager.redraw();
                return true;
            }
        }
        
        return false;
    }
    
    handleEditModeMove(x, y) {
        if (this.isDraggingVertex && this.selectedVertexIndex >= 0) {
            this.ringAt(this.selectedRing)[this.selectedVertexIndex] = [x, y];
            if (window.canvasManager) window.canvasManager.redraw();
            return true;
        }
        return false;
    }

    handleEditModeUp() {
        this.isDraggingVertex = false;
        this.selectedVertexIndex = -1;
        this.selectedRing = -1;
    }

    // The rings that can be edited, the lume first (it lies inside the outline, on top of it)
    editableRings() {
        return [...this.polygonHoles.map((_, k) => k), -1];
    }

    // The vertex under (x, y): { ring, index }, or null
    findVertexAtPosition(x, y) {
        if (!window.canvasManager) return null;

        const scale = window.canvasManager.scale;
        const hitRadius = this.vertexHitRadius / scale;

        for (const ring of this.editableRings()) {
            const vertices = this.ringAt(ring);
            for (let i = 0; i < vertices.length; i++) {
                const [vx, vy] = vertices[i];
                const dist = Math.sqrt((x - vx) ** 2 + (y - vy) ** 2);
                if (dist <= hitRadius) {
                    return { ring, index: i };
                }
            }
        }
        return null;
    }

    // The edge under (x, y): { ring, edgeIndex, insertIndex }, or null
    findEdgeAtPosition(x, y) {
        if (!window.canvasManager) return null;

        const scale = window.canvasManager.scale;
        const hitRadius = this.vertexHitRadius / scale;

        for (const ring of this.editableRings()) {
            const vertices = this.ringAt(ring);
            if (vertices.length < 2) continue;

            for (let i = 0; i < vertices.length; i++) {
                const p1 = vertices[i];
                const p2 = vertices[(i + 1) % vertices.length];

                const dist = this.perpendicularDistance([x, y], p1, p2);

                // Also check if point is within the segment bounds
                const minX = Math.min(p1[0], p2[0]) - hitRadius;
                const maxX = Math.max(p1[0], p2[0]) + hitRadius;
                const minY = Math.min(p1[1], p2[1]) - hitRadius;
                const maxY = Math.max(p1[1], p2[1]) + hitRadius;

                if (dist <= hitRadius && x >= minX && x <= maxX && y >= minY && y <= maxY) {
                    return {
                        ring,
                        edgeIndex: i,
                        insertIndex: i + 1
                    };
                }
            }
        }
        return null;
    }
    
    setupPolygonControls() {
        // Close polygon button
        const closePolygonBtn = document.getElementById('close-polygon-btn');
        if (closePolygonBtn) {
            closePolygonBtn.addEventListener('click', () => {
                this.closePolygon();
            });
        }
        
        // Clear polygon button
        const clearPolygonBtn = document.getElementById('clear-polygon-btn');
        if (clearPolygonBtn) {
            clearPolygonBtn.addEventListener('click', () => {
                this.clearPolygon();
            });
        }
        
        // Undo last polygon point button
        const undoPolygonPointBtn = document.getElementById('undo-polygon-point-btn');
        if (undoPolygonPointBtn) {
            undoPolygonPointBtn.addEventListener('click', () => {
                this.removeLastPolygonPoint();
            });
        }
        
        // Keyboard shortcut to close polygon or finish/cancel edit
        document.addEventListener('keydown', (e) => {
            if (this.isEditingPolygon) {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    this.finishEditing();
                    return;
                } else if (e.key === 'Escape') {
                    e.preventDefault();
                    this.cancelEditing();
                    return;
                }
            }
            if (window.app && window.app.currentMode === 'polygon') {
                if (e.key === 'Enter' && this.polygonVertices.length >= 3) {
                    this.closePolygon();
                } else if (e.key === 'Escape') {
                    // If there are points, remove the last one; otherwise clear all
                    if (this.polygonVertices.length > 0) {
                        this.removeLastPolygonPoint();
                    } else {
                        this.clearPolygon();
                    }
                } else if (e.key === 'Backspace') {
                    // Backspace always removes last point
                    if (this.polygonVertices.length > 0) {
                        this.removeLastPolygonPoint();
                    }
                }
            }
        });
    }
    
    removeLastPolygonPoint() {
        if (this.polygonVertices.length > 0) {
            this.polygonVertices.pop();
            this.updatePolygonControls();
            if (window.canvasManager) {
                window.canvasManager.redraw();
            }
        }
    }
    
    updatePolygonControls() {
        const numPoints = this.polygonVertices.length;
        
        // Update counter
        const counter = document.getElementById('polygon-points-counter');
        if (counter) {
            counter.textContent = `Points: ${numPoints}`;
        }
        
        // Update button states
        const closeBtn = document.getElementById('close-polygon-btn');
        const clearBtn = document.getElementById('clear-polygon-btn');
        const undoBtn = document.getElementById('undo-polygon-point-btn');
        
        if (closeBtn) closeBtn.disabled = numPoints < 3;
        if (clearBtn) clearBtn.disabled = numPoints === 0;
        if (undoBtn) undoBtn.disabled = numPoints === 0;
    }
    
    setupCanvasInteraction() {
        const canvas = document.getElementById('main-canvas');
        
        // Prevent context menu on right-click (for vertex deletion)
        canvas.addEventListener('contextmenu', (e) => {
            if (this.isEditingPolygon) {
                e.preventDefault();
            }
        });
        
        canvas.addEventListener('mousedown', (e) => {
            if (!window.app || !window.app.sessionId) return;
            if (!window.canvasManager) return;
            
            const coords = window.canvasManager.getImageCoordinates(e);
            
            // Handle polygon edit mode
            if (this.isEditingPolygon && window.app.currentMode === 'polygon') {
                if (this.handleEditModeClick(coords.x, coords.y, e)) {
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
            }
            
            // Box mode
            if (window.app.currentMode === 'box') {
                if (e.button !== 0 || e.ctrlKey) return;
                console.log('Box mode: mousedown');
                this.boxStart = coords;
                this.isDrawingBox = true;
            }
        });
        
        canvas.addEventListener('mousemove', (e) => {
            if (!window.canvasManager) return;
            
            const coords = window.canvasManager.getImageCoordinates(e);
            
            // Handle vertex dragging in edit mode
            if (this.isEditingPolygon && this.isDraggingVertex) {
                this.handleEditModeMove(coords.x, coords.y);
                e.preventDefault();
                return;
            }
            
            // Box preview
            if (this.isDrawingBox) {
                this.boxEnd = coords;
                this.drawBoxPreview();
            }

            // Polygon live drawing preview with closing edge
            if (window.app && window.app.currentMode === 'polygon' && !this.isEditingPolygon && !this.isPolygonClosed && this.polygonVertices.length > 0) {
                this.currentMousePos = coords;
                window.canvasManager.redraw();
            }
        });

        canvas.addEventListener('mouseleave', () => {
            if (this.currentMousePos) {
                this.currentMousePos = null;
                const canvasEl = document.getElementById('main-canvas');
                if (canvasEl) canvasEl.style.cursor = '';
                if (window.canvasManager) {
                    window.canvasManager.redraw();
                }
            }
        });
        
        canvas.addEventListener('mouseup', (e) => {
            // Handle edit mode mouse up
            if (this.isEditingPolygon && this.isDraggingVertex) {
                this.handleEditModeUp();
                e.preventDefault();
                return;
            }
            
            // Box mode
            if (this.isDrawingBox) {
                console.log('Box mode: mouseup');
                if (!window.canvasManager) return;
                
                const coords = window.canvasManager.getImageCoordinates(e);
                this.boxEnd = coords;
                this.isDrawingBox = false;
                this.segmentWithBox();
            }
        });
        
        canvas.addEventListener('click', (e) => {
            console.log('Canvas click event triggered', {
                hasApp: !!window.app,
                hasSessionId: window.app ? !!window.app.sessionId : false,
                currentMode: window.app ? window.app.currentMode : 'unknown',
                isEditingPolygon: this.isEditingPolygon
            });
            
            if (!window.app || !window.app.sessionId) {
                if (window.app) {
                    window.app.showNotification('Please upload an image first', 'warning');
                }
                return;
            }
            
            if (!window.canvasManager) {
                console.error('Canvas manager not available');
                return;
            }
            
            // Skip if in edit mode (handled by mousedown)
            if (this.isEditingPolygon) {
                return;
            }
            
            const coords = window.canvasManager.getImageCoordinates(e);
            console.log('Coordinates:', coords, 'Mode:', window.app.currentMode);
            
            // A click on a suggested shape uses it (not while a polygon is being drawn)
            const mode = window.app.currentMode;
            if (this.candidates.length && (mode === 'point' || (mode === 'polygon' && !this.polygonVertices.length))) {
                const candidate = this.candidateAt(coords.x, coords.y);
                if (candidate) { this.useCandidate(candidate); return; }
            }

            switch(window.app.currentMode) {
                case 'point':
                    console.log('Adding point at', coords);
                    this.addPoint(coords.x, coords.y);
                    break;
                case 'polygon':
                    console.log('Adding polygon vertex at', coords);
                    this.addPolygonVertex(coords.x, coords.y);
                    break;
                case 'rotation':
                    console.log('Setting rotation center at', coords);
                    window.app.setRotationCenter(coords.x, coords.y);
                    break;
                case 'lume':
                    this.pickLumeAt(coords.x, coords.y);
                    break;
            }
        });
        
        // Double-click to close polygon
        canvas.addEventListener('dblclick', (e) => {
            if (!window.app || window.app.currentMode !== 'polygon') return;
            if (this.isEditingPolygon) return;  // Don't close in edit mode
            if (this.polygonVertices.length >= 3) {
                e.preventDefault();
                // If double click added a duplicate vertex at the same location, remove it
                if (this.polygonVertices.length >= 4) {
                    const last = this.polygonVertices[this.polygonVertices.length - 1];
                    const prev = this.polygonVertices[this.polygonVertices.length - 2];
                    if (Math.hypot(last[0] - prev[0], last[1] - prev[1]) < 8) {
                        this.polygonVertices.pop();
                    }
                }
                this.closePolygon();
            }
        });
    }
    
    addPolygonVertex(x, y) {
        if (this.isPolygonClosed) {
            // Reset if polygon was already closed
            this.clearPolygon();
        }

        // Check if clicking near the start vertex to close the polygon
        if (this.polygonVertices.length >= 3 && window.canvasManager) {
            const [startX, startY] = this.polygonVertices[0];
            const scale = window.canvasManager.scale;
            const dist = Math.hypot(x - startX, y - startY) * scale;
            if (dist <= 18) {
                console.log('Clicked near start vertex, closing polygon');
                this.closePolygon();
                return;
            }
        }
        
        this.polygonVertices.push([x, y]);
        console.log('Polygon vertices:', this.polygonVertices.length);
        
        // Update buttons and counter
        this.updatePolygonControls();
        
        // Redraw canvas to show polygon
        if (window.canvasManager) {
            window.canvasManager.redraw();
        }
    }
    
    closePolygon() {
        if (this.polygonVertices.length < 3) {
            if (window.app) {
                window.app.showNotification('Need at least 3 vertices to create a polygon', 'warning');
            }
            return;
        }
        
        console.log('Closing polygon with', this.polygonVertices.length, 'vertices');
        
        this.isPolygonClosed = true;
        this.isManualMask = true;  // This is a manual mask
        this.currentMousePos = null;
        const canvasEl = document.getElementById('main-canvas');
        if (canvasEl) canvasEl.style.cursor = '';
        
        // Convert polygon to contours format for display
        this.previewContours = [this.polygonVertices.slice()];  // Clone the vertices
        
        // Create a simple mask representation from polygon
        // The actual mask will be created on the backend from contours
        this.currentMask = this.createMaskFromPolygon();
        this.onNewMask([]);

        // Redraw with filled polygon
        if (window.canvasManager) {
            window.canvasManager.redraw();
        }

        // Enable add segment button
        document.getElementById('add-segment-btn').disabled = false;
        document.getElementById('clear-preview-btn').disabled = false;
        
        if (window.app) {
            window.app.showNotification('Polygon created! Click "Add Segment" to confirm.', 'success');
        }
    }
    
    createMaskFromPolygon() {
        // Create a mask array from polygon vertices
        // This will be processed on the backend to create the actual binary mask
        // For now, we just return the polygon data - the backend will convert it
        return {
            type: 'polygon',
            vertices: this.polygonVertices.slice(),
            isManual: true
        };
    }
    
    clearPolygon() {
        this.polygonVertices = [];
        this.isPolygonClosed = false;
        this.isManualMask = false;
        this.currentMousePos = null;
        const canvasEl = document.getElementById('main-canvas');
        if (canvasEl) canvasEl.style.cursor = '';
        
        // Update buttons and counter
        this.updatePolygonControls();
        
        // Clear preview if it was from polygon
        if (this.currentMask && this.currentMask.type === 'polygon') {
            this.currentMask = null;
            this.previewContours = null;
            document.getElementById('add-segment-btn').disabled = true;
            document.getElementById('clear-preview-btn').disabled = true;
        }
        
        // Redraw canvas
        if (window.canvasManager) {
            window.canvasManager.redraw();
        }
    }
    
    drawPolygonPreview() {
        if (!window.canvasManager || this.polygonVertices.length === 0) return;
        
        const ctx = window.canvasManager.ctx;
        const scale = window.canvasManager.scale;
        const offsetX = window.canvasManager.offsetX;
        const offsetY = window.canvasManager.offsetY;
        const canvasEl = document.getElementById('main-canvas');
        
        ctx.save();
        
        // Different style for edit mode
        const isEditing = this.isEditingPolygon;
        
        if (isEditing || this.isPolygonClosed) {
            // Draw polygon lines
            ctx.strokeStyle = isEditing ? '#00aaff' : '#00ff00';
            ctx.lineWidth = isEditing ? 2.5 : 2;
            ctx.setLineDash(this.isPolygonClosed ? [] : [5, 5]);
            
            ctx.beginPath();
            
            for (let i = 0; i < this.polygonVertices.length; i++) {
                const [x, y] = this.polygonVertices[i];
                const canvasX = x * scale + offsetX;
                const canvasY = y * scale + offsetY;
                
                if (i === 0) {
                    ctx.moveTo(canvasX, canvasY);
                } else {
                    ctx.lineTo(canvasX, canvasY);
                }
            }
            
            // Close path if polygon is closed
            if (this.isPolygonClosed && this.polygonVertices.length > 2) {
                ctx.closePath();
                // The lume is not part of the fill (even-odd)
                const fillPath = new Path2D();
                [this.polygonVertices, ...(isEditing ? this.polygonHoles : this.previewHoles)].forEach(ring => {
                    ring.forEach(([x, y], i) => {
                        const px = x * scale + offsetX, py = y * scale + offsetY;
                        if (i === 0) fillPath.moveTo(px, py); else fillPath.lineTo(px, py);
                    });
                    fillPath.closePath();
                });
                ctx.fillStyle = isEditing ? 'rgba(0, 170, 255, 0.15)' : 'rgba(0, 255, 0, 0.2)';
                ctx.fill(fillPath, 'evenodd');
            }

            ctx.stroke();

            // The lume while it is edited: dashed orange, with its own vertices
            if (isEditing) {
                this.polygonHoles.forEach((ring, k) => {
                    ctx.beginPath();
                    ring.forEach(([x, y], i) => {
                        const px = x * scale + offsetX, py = y * scale + offsetY;
                        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
                    });
                    ctx.closePath();
                    ctx.strokeStyle = '#ea580c';
                    ctx.lineWidth = 2.5;
                    ctx.setLineDash([6, 4]);
                    ctx.stroke();
                    ctx.setLineDash([]);

                    ring.forEach(([x, y], i) => {
                        const isSelected = this.selectedRing === k && i === this.selectedVertexIndex;
                        ctx.beginPath();
                        ctx.arc(x * scale + offsetX, y * scale + offsetY, 7, 0, 2 * Math.PI);
                        ctx.fillStyle = isSelected ? '#ff0000' : '#ea580c';
                        ctx.fill();
                        ctx.strokeStyle = isSelected ? '#ffffff' : '#000000';
                        ctx.lineWidth = isSelected ? 2 : 1;
                        ctx.stroke();
                    });
                });
                ctx.strokeStyle = '#00aaff';
                ctx.lineWidth = 2.5;
            }

            // Draw vertices
            for (let i = 0; i < this.polygonVertices.length; i++) {
                const [x, y] = this.polygonVertices[i];
                const canvasX = x * scale + offsetX;
                const canvasY = y * scale + offsetY;

                const isSelected = (this.selectedRing === -1 && i === this.selectedVertexIndex);
                const vertexRadius = isEditing ? 8 : 6;
                
                ctx.beginPath();
                ctx.arc(canvasX, canvasY, vertexRadius, 0, 2 * Math.PI);
                
                // Vertex colors
                if (isSelected) {
                    ctx.fillStyle = '#ff0000';  // Selected vertex is red
                } else if (isEditing) {
                    ctx.fillStyle = '#00aaff';  // Edit mode vertices are blue
                } else if (i === 0) {
                    ctx.fillStyle = '#ff6b6b';  // First vertex is light red
                } else {
                    ctx.fillStyle = '#ffffff';  // Other vertices are white
                }
                
                ctx.fill();
                ctx.strokeStyle = isSelected ? '#ffffff' : '#000000';
                ctx.lineWidth = isSelected ? 2 : 1;
                ctx.setLineDash([]);
                ctx.stroke();
                
                // Draw vertex number (only in draw mode or if few vertices)
                if (!isEditing || this.polygonVertices.length <= 20) {
                    ctx.fillStyle = '#000000';
                    ctx.font = isEditing ? 'bold 10px Arial' : '10px Arial';
                    ctx.fillText((i + 1).toString(), canvasX + 10, canvasY - 10);
                }
            }
        } else {
            // ========================================================
            // DRAWING MODE: Show live closing preview (>= 2 points)
            // ========================================================
            const startP = this.polygonVertices[0];
            const startCanvasX = startP[0] * scale + offsetX;
            const startCanvasY = startP[1] * scale + offsetY;
            
            let isNearStart = false;
            let mouseCanvasX = null;
            let mouseCanvasY = null;
            
            if (this.currentMousePos) {
                mouseCanvasX = this.currentMousePos.x * scale + offsetX;
                mouseCanvasY = this.currentMousePos.y * scale + offsetY;
                if (this.polygonVertices.length >= 3) {
                    const distToStart = Math.hypot(mouseCanvasX - startCanvasX, mouseCanvasY - startCanvasY);
                    if (distToStart <= 18) {
                        isNearStart = true;
                        mouseCanvasX = startCanvasX;
                        mouseCanvasY = startCanvasY;
                    }
                }
            }
            
            if (canvasEl) {
                canvasEl.style.cursor = isNearStart ? 'pointer' : 'crosshair';
            }

            // 1. Semi-transparent fill of the preview polygon
            const previewVertices = this.polygonVertices.map(p => [p[0] * scale + offsetX, p[1] * scale + offsetY]);
            if (mouseCanvasX !== null && mouseCanvasY !== null && !isNearStart) {
                previewVertices.push([mouseCanvasX, mouseCanvasY]);
            }
            
            if (previewVertices.length >= 3) {
                ctx.beginPath();
                ctx.moveTo(previewVertices[0][0], previewVertices[0][1]);
                for (let i = 1; i < previewVertices.length; i++) {
                    ctx.lineTo(previewVertices[i][0], previewVertices[i][1]);
                }
                ctx.closePath();
                ctx.fillStyle = isNearStart ? 'rgba(13, 148, 136, 0.18)' : 'rgba(194, 65, 12, 0.12)';
                ctx.fill();
            }

            // 2. Placed solid edges between existing vertices
            ctx.beginPath();
            ctx.setLineDash([]);
            ctx.strokeStyle = '#c2410c';  // Terracotta Primary
            ctx.lineWidth = 2.5;
            for (let i = 0; i < this.polygonVertices.length; i++) {
                const [x, y] = this.polygonVertices[i];
                const canvasX = x * scale + offsetX;
                const canvasY = y * scale + offsetY;
                if (i === 0) ctx.moveTo(canvasX, canvasY);
                else ctx.lineTo(canvasX, canvasY);
            }
            ctx.stroke();

            // 3. Floating edge from last placed vertex to cursor
            const lastP = this.polygonVertices[this.polygonVertices.length - 1];
            const lastCanvasX = lastP[0] * scale + offsetX;
            const lastCanvasY = lastP[1] * scale + offsetY;
            
            if (mouseCanvasX !== null && mouseCanvasY !== null && !isNearStart) {
                ctx.beginPath();
                ctx.setLineDash([5, 4]);
                ctx.strokeStyle = '#ea580c';
                ctx.lineWidth = 2;
                ctx.moveTo(lastCanvasX, lastCanvasY);
                ctx.lineTo(mouseCanvasX, mouseCanvasY);
                ctx.stroke();
            }

            // 4. CLOSING PREVIEW LINE (Shows how polygon will close back to P0!)
            if (this.polygonVertices.length >= 2) {
                ctx.beginPath();
                ctx.setLineDash([4, 4]);
                ctx.strokeStyle = isNearStart ? '#0d9488' : 'rgba(13, 148, 136, 0.9)';  // Mediterranean Teal
                ctx.lineWidth = isNearStart ? 2.5 : 2;
                
                if (mouseCanvasX !== null && mouseCanvasY !== null && !isNearStart) {
                    ctx.moveTo(mouseCanvasX, mouseCanvasY);
                    ctx.lineTo(startCanvasX, startCanvasY);
                } else {
                    ctx.moveTo(lastCanvasX, lastCanvasY);
                    ctx.lineTo(startCanvasX, startCanvasY);
                }
                ctx.stroke();
            }

            // 5. Draw mouse cursor preview point if active
            if (mouseCanvasX !== null && mouseCanvasY !== null && !isNearStart) {
                ctx.beginPath();
                ctx.arc(mouseCanvasX, mouseCanvasY, 4, 0, 2 * Math.PI);
                ctx.fillStyle = '#ea580c';
                ctx.fill();
                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 1.5;
                ctx.stroke();
            }

            // 6. Draw vertices
            for (let i = 0; i < this.polygonVertices.length; i++) {
                const [x, y] = this.polygonVertices[i];
                const canvasX = x * scale + offsetX;
                const canvasY = y * scale + offsetY;
                
                ctx.beginPath();
                if (i === 0) {
                    // Distinct start vertex
                    ctx.arc(canvasX, canvasY, 7, 0, 2 * Math.PI);
                    ctx.fillStyle = '#c2410c';  // Terracotta
                    ctx.fill();
                    ctx.strokeStyle = '#ffffff';
                    ctx.lineWidth = 2;
                    ctx.stroke();

                    // If near start, draw glowing teal snap ring and tooltip
                    if (isNearStart) {
                        ctx.beginPath();
                        ctx.arc(canvasX, canvasY, 14, 0, 2 * Math.PI);
                        ctx.strokeStyle = '#0d9488';
                        ctx.lineWidth = 2.5;
                        ctx.stroke();

                        // Tooltip badge
                        ctx.fillStyle = '#1c1917';
                        const text = 'Click to close';
                        ctx.font = 'bold 11px system-ui, sans-serif';
                        const textWidth = ctx.measureText(text).width;
                        const badgeX = canvasX + 12;
                        const badgeY = canvasY - 14;
                        ctx.beginPath();
                        if (ctx.roundRect) {
                            ctx.roundRect(badgeX, badgeY - 14, textWidth + 12, 20, 4);
                        } else {
                            ctx.rect(badgeX, badgeY - 14, textWidth + 12, 20);
                        }
                        ctx.fill();
                        ctx.fillStyle = '#ffffff';
                        ctx.fillText(text, badgeX + 6, badgeY);
                    }
                } else {
                    ctx.arc(canvasX, canvasY, 5, 0, 2 * Math.PI);
                    ctx.fillStyle = '#ffffff';
                    ctx.fill();
                    ctx.strokeStyle = '#1c1917';
                    ctx.lineWidth = 1.5;
                    ctx.stroke();
                }

                // Vertex number
                if (this.polygonVertices.length <= 25 && !isNearStart) {
                    ctx.fillStyle = '#1c1917';
                    ctx.font = 'bold 10px system-ui, sans-serif';
                    ctx.fillText((i + 1).toString(), canvasX + 9, canvasY - 8);
                }
            }
        }
        
        ctx.restore();
    }
    
    addPoint(x, y) {
        console.log('addPoint called with:', x, y);
        
        // Get current point label (positive or negative)
        const labelRadio = document.querySelector('input[name="point-label"]:checked');
        const label = parseInt(labelRadio.value);
        
        console.log('Point label:', label);
        
        this.points.push([x, y]);
        this.labels.push(label);
        this.updateUndoButton();
        
        console.log('Total points:', this.points.length);
        
        // Redraw canvas to show the new point
        if (window.canvasManager) {
            window.canvasManager.redraw();
        }
        
        // Perform segmentation
        this.segmentWithPoints();
    }
    
    drawBoxPreview() {
        if (!this.boxStart || !this.boxEnd || !window.canvasManager) return;
        
        window.canvasManager.redraw();
        
        const ctx = window.canvasManager.ctx;
        const start = window.canvasManager.imageToCanvas(this.boxStart.x, this.boxStart.y);
        const end = window.canvasManager.imageToCanvas(this.boxEnd.x, this.boxEnd.y);
        
        ctx.save();
        ctx.strokeStyle = '#00ff00';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        
        ctx.strokeRect(
            start.x,
            start.y,
            end.x - start.x,
            end.y - start.y
        );
        
        ctx.restore();
    }
    
    async segmentWithPoints() {
        if (this.points.length === 0) return;
        
        try {
            const response = await fetch('/api/segment', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    session_id: app.sessionId,
                    prompt_type: 'point',
                    points: this.points,
                    labels: this.labels
                })
            });
            
            const data = await response.json();
            
            if (data.success) {
                this.currentMask = data.mask;
                this.previewContours = data.contours;
                this.isManualMask = false;  // SAM mask, not manual
                this.onNewMask(data.holes);

                // Redraw canvas with preview
                if (window.canvasManager) {
                    window.canvasManager.redraw();
                }

                // Enable buttons
                document.getElementById('add-segment-btn').disabled = false;
                document.getElementById('clear-preview-btn').disabled = false;
                document.getElementById('edit-mask-btn').disabled = false;  // Enable edit
            } else {
                throw new Error(data.error || 'Segmentation failed');
            }
        } catch (error) {
            console.error('Segmentation error:', error);
            if (window.app) {
                app.showNotification('Segmentation failed: ' + error.message, 'error');
            }
        }
    }

    async segmentWithBox() {
        if (!this.boxStart || !this.boxEnd) return;
        
        // Calculate box coordinates
        const x1 = Math.min(this.boxStart.x, this.boxEnd.x);
        const y1 = Math.min(this.boxStart.y, this.boxEnd.y);
        const x2 = Math.max(this.boxStart.x, this.boxEnd.x);
        const y2 = Math.max(this.boxStart.y, this.boxEnd.y);
        
        try {
            const response = await fetch('/api/segment', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    session_id: app.sessionId,
                    prompt_type: 'box',
                    box: [x1, y1, x2, y2]
                })
            });
            
            const data = await response.json();
            
            if (data.success) {
                this.currentMask = data.mask;
                this.previewContours = data.contours;
                this.isManualMask = false;  // SAM mask, not manual
                this.onNewMask(data.holes);

                // Redraw canvas with preview
                if (window.canvasManager) {
                    window.canvasManager.redraw();
                }

                // Enable buttons
                document.getElementById('add-segment-btn').disabled = false;
                document.getElementById('clear-preview-btn').disabled = false;
                document.getElementById('edit-mask-btn').disabled = false;  // Enable edit
            } else {
                throw new Error(data.error || 'Segmentation failed');
            }
        } catch (error) {
            console.error('Segmentation error:', error);
            if (window.app) {
                app.showNotification('Segmentation failed: ' + error.message, 'error');
            }
        }

        // Reset box
        this.boxStart = null;
        this.boxEnd = null;
    }
    
    clearCurrentSegment() {
        this.hideCategoryMenu();
        this.points = [];
        this.labels = [];
        this.boxStart = null;
        this.boxEnd = null;
        this.currentMask = null;
        this.previewContours = null;
        
        // Clear polygon mode
        this.polygonVertices = [];
        this.isPolygonClosed = false;
        this.isManualMask = false;
        
        // Clear editing mode
        this.isEditingPolygon = false;
        this.selectedVertexIndex = -1;
        this.isDraggingVertex = false;
        this.originalContour = null;  // Clear original contour
        this.previewHoles = [];
        this.polygonHoles = [];
        this.selectedRing = -1;
        this.backupPreviewHoles = null;
        this.lumeTried = false;

        // Update polygon buttons
        const closeBtn = document.getElementById('close-polygon-btn');
        const clearBtn = document.getElementById('clear-polygon-btn');
        const editMaskBtn = document.getElementById('edit-mask-btn');
        if (closeBtn) closeBtn.disabled = true;
        if (clearBtn) clearBtn.disabled = true;
        if (editMaskBtn) editMaskBtn.disabled = true;
        
        // Reset edit controls visibility
        const drawControls = document.getElementById('polygon-draw-controls');
        const editControls = document.getElementById('polygon-edit-controls');
        if (drawControls) drawControls.style.display = 'block';
        if (editControls) editControls.style.display = 'none';
        
        this.updateUndoButton();
        this.refreshLumeUI();

        // Redraw canvas
        if (window.canvasManager) {
            window.canvasManager.redraw();
        }
    }
}
