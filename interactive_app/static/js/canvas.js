// Canvas Manager - Handles canvas drawing and interactions

class CanvasManager {
    constructor(canvasId) {
        this.canvas = document.getElementById(canvasId);
        this.ctx = this.canvas.getContext('2d');
        this.image = null;
        this.svgImage = null;  // For SVG preview overlay
        this.scale = 1;
        this.offsetX = 0;
        this.offsetY = 0;
        this.isDragging = false;
        this.lastMouseX = 0;
        this.lastMouseY = 0;
        this.mode = 'point';
        this.rotationCenter = null;
        this.previewRotationCenter = null;
        this.savedMasks = [];  // Array to store all added masks with their colors

        this.init();
    }

    init() {
        this.setupEventListeners();
        this.resize();
        window.addEventListener('resize', () => this.resize());

        // Listen for image selection from grid
        document.addEventListener('imageSelected', (e) => {
            const { projectId, filename } = e.detail;
            const imageUrl = `/api/projects/${projectId}/images/${encodeURIComponent(filename)}?folder=uploads`;
            this.loadImage(imageUrl);

            // Hide the "Upload an image" message
            const canvasMessage = document.getElementById('canvas-message');
            if (canvasMessage) {
                canvasMessage.style.display = 'none';
            }
        });
    }

    setupEventListeners() {
        // Mouse events for panning
        this.canvas.addEventListener('mousedown', (e) => {
            if (e.button === 1 || (e.button === 0 && e.ctrlKey)) {
                // Middle mouse or Ctrl+Left for panning
                this.isDragging = true;
                this.lastMouseX = e.clientX;
                this.lastMouseY = e.clientY;
                this.canvas.style.cursor = 'grabbing';
                e.preventDefault();
                e.stopPropagation(); // Stop propagation only for panning
            }
            // Don't prevent default or stop propagation for normal clicks
            // Let them through to segmentation handlers
        });

        this.canvas.addEventListener('mousemove', (e) => {
            if (this.isDragging) {
                const dx = e.clientX - this.lastMouseX;
                const dy = e.clientY - this.lastMouseY;

                this.offsetX += dx;
                this.offsetY += dy;

                this.lastMouseX = e.clientX;
                this.lastMouseY = e.clientY;

                this.redraw();
                e.preventDefault(); // Prevent default only during dragging
            } else if (this.mode === 'rotation' && this.image) {
                this.previewRotationCenter = this.getImageCoordinates(e);
                this.redraw();
            }
        });

        this.canvas.addEventListener('mouseup', (e) => {
            if (this.isDragging) {
                this.isDragging = false;
                this.updateCursor();
                e.preventDefault(); // Prevent default only if we were dragging
            }
        });

        this.canvas.addEventListener('mouseleave', () => {
            this.isDragging = false;
            this.updateCursor();
            if (this.previewRotationCenter) {
                this.previewRotationCenter = null;
                this.redraw();
            }
        });

        // Mouse wheel for zooming
        this.canvas.addEventListener('wheel', (e) => {
            e.preventDefault();
            const delta = e.deltaY > 0 ? 0.9 : 1.1;
            this.zoom(delta, e.offsetX, e.offsetY);
        });
    }

    resize() {
        const container = this.canvas.parentElement;
        if (!container) return;
        const w = container.clientWidth;
        const h = container.clientHeight;
        if (w === 0 || h === 0) {
            return;
        }

        const hadZero = (this.canvas.width === 0 || this.canvas.height === 0);
        this.canvas.width = w;
        this.canvas.height = h;

        if (hadZero || !this.scale || this.scale <= 0 || isNaN(this.scale)) {
            this.fitToCanvas();
        }
        this.redraw();
    }

    loadImage(imageUrl) {
        console.log('CanvasManager.loadImage called with:', imageUrl);

        // Clear all previous data when loading a new image
        this.savedMasks = [];
        this.svgImage = null;
        this.rotationCenter = null;

        const img = new Image();
        img.onload = () => {
            console.log('Image loaded successfully:', img.width, 'x', img.height);
            this.image = img;
            this.resize();
            this.fitToCanvas();
            this.redraw();

            // Hide the "Upload an image" message
            const canvasMessage = document.getElementById('canvas-message');
            if (canvasMessage) {
                canvasMessage.style.display = 'none';
            }
            console.log('Canvas should now show the image');
        };
        img.onerror = (e) => {
            console.error('Failed to load image:', imageUrl, e);
        };
        img.src = imageUrl;
        console.log('Image loading started...');
    }

    fitToCanvas() {
        if (!this.image || !this.canvas.width || !this.canvas.height) return;

        // Calculate scale to fit image entirely within canvas (90% to leave some margin)
        const scaleX = (this.canvas.width * 0.9) / this.image.width;
        const scaleY = (this.canvas.height * 0.9) / this.image.height;
        this.scale = Math.min(scaleX, scaleY);

        // Center image
        this.offsetX = (this.canvas.width - this.image.width * this.scale) / 2;
        this.offsetY = (this.canvas.height - this.image.height * this.scale) / 2;
    }

    zoom(factor, centerX = null, centerY = null) {
        const oldScale = this.scale;
        this.scale *= factor;

        // Limit zoom
        this.scale = Math.max(0.1, Math.min(10, this.scale));

        if (centerX !== null && centerY !== null) {
            // Zoom towards cursor position
            const scaleChange = this.scale / oldScale;
            this.offsetX = centerX - (centerX - this.offsetX) * scaleChange;
            this.offsetY = centerY - (centerY - this.offsetY) * scaleChange;
        }

        this.redraw();
    }

    resetView() {
        this.fitToCanvas();
        this.redraw();
    }

    redraw() {
        console.log('=== REDRAW DEBUG ===');
        console.log('Image loaded:', !!this.image);
        if (this.image) {
            console.log('Image dimensions:', this.image.width, 'x', this.image.height);
        }
        console.log('Canvas dimensions:', this.canvas.width, 'x', this.canvas.height);
        console.log('Scale:', this.scale, 'Offset:', this.offsetX, this.offsetY);
        console.log('SVG overlay present:', !!this.svgImage);
        console.log('Saved masks count:', this.savedMasks.length);
        console.log('Preview contours present:', !!(window.segmentationManager && segmentationManager.previewContours));

        // Clear canvas - Force a complete clear
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

        // Draw custom background (White with dot grid)
        this.drawBackground();

        console.log('Canvas background drawn');

        // Draw image if loaded
        if (this.image) {
            console.log('Attempting to draw image...');
            this.ctx.save();
            this.ctx.translate(this.offsetX, this.offsetY);
            this.ctx.scale(this.scale, this.scale);
            this.ctx.drawImage(this.image, 0, 0);
            this.ctx.restore();
            console.log('Background image drawn successfully');
        } else {
            console.warn('No image to draw!');
        }

        // Draw SVG overlay if available (replaces masks view)
        if (this.svgImage) {
            console.log('Drawing SVG overlay instead of masks');
            this.ctx.save();
            this.ctx.translate(this.offsetX, this.offsetY);
            this.ctx.scale(this.scale, this.scale);
            this.ctx.drawImage(this.svgImage, 0, 0);
            this.ctx.restore();
        } else {
            // Draw all saved masks (only if SVG is not shown)
            console.log('Drawing saved masks:', this.savedMasks.length);
            this.savedMasks.forEach((maskData, idx) => {
                console.log(`  Drawing mask ${idx}: ${maskData.name} (ID: ${maskData.segmentId})`);
                this.drawContours(maskData.contours, maskData.color, maskData.fillColor, maskData.holes || []);
            });
        }

        // Shapes suggested without SAM, waiting for a click
        if (window.segmentationManager && segmentationManager.candidates.length) {
            segmentationManager.drawCandidates(this);
        }

        // Draw rotation center if set
        if (this.rotationCenter) {
            this.drawRotationCenterMarker(this.rotationCenter.x, this.rotationCenter.y, false);
        }

        // Draw live rotation center preview if in rotation mode
        if (this.mode === 'rotation' && this.previewRotationCenter) {
            this.drawRotationCenterMarker(this.previewRotationCenter.x, this.previewRotationCenter.y, true);
        }

        // Draw current points if available
        if (window.segmentationManager && segmentationManager.points && segmentationManager.points.length > 0) {
            segmentationManager.points.forEach((point, index) => {
                this.drawPointMarker(point[0], point[1], segmentationManager.labels[index]);
            });
        }

        // Draw current segmentation preview if available
        if (window.segmentationManager && segmentationManager.previewContours) {
            // (while the lume is edited, the segmentation manager draws it)
            const lume = segmentationManager.isEditingPolygon ? [] : segmentationManager.previewHoles;
            this.drawContours(segmentationManager.previewContours, '#00ff00', 'rgba(0, 255, 0, 0.2)', lume);
        }

        // Draw polygon preview if in polygon mode
        if (window.segmentationManager && segmentationManager.polygonVertices && segmentationManager.polygonVertices.length > 0) {
            segmentationManager.drawPolygonPreview();
        }
    }

    // holes: the openings inside the contours (the lume of a handle), left out of the fill and drawn dashed
    drawContours(contours, strokeColor = '#00ff00', fillColor = 'rgba(0, 255, 0, 0.2)', holes = []) {
        this.ctx.save();
        this.ctx.translate(this.offsetX, this.offsetY);
        this.ctx.scale(this.scale, this.scale);

        this.ctx.strokeStyle = strokeColor;
        this.ctx.lineWidth = 2 / this.scale;
        this.ctx.fillStyle = fillColor;

        const tracePath = (ring, path = this.ctx) => {
            path.moveTo(ring[0][0], ring[0][1]);
            for (let i = 1; i < ring.length; i++) {
                path.lineTo(ring[i][0], ring[i][1]);
            }
            path.closePath();
        };
        const rings = holes.filter(ring => ring.length >= 3);

        contours.forEach(contour => {
            if (contour.length < 2) return;

            // A contour with the openings that lie inside it: even-odd, so that they stay empty
            const fillPath = new Path2D();
            tracePath(contour, fillPath);
            rings.forEach(ring => tracePath(ring, fillPath));
            this.ctx.fill(fillPath, 'evenodd');

            this.ctx.beginPath();
            tracePath(contour);
            this.ctx.stroke();
        });

        if (rings.length > 0) {
            this.ctx.strokeStyle = '#ea580c';
            this.ctx.setLineDash([6 / this.scale, 4 / this.scale]);
            rings.forEach(ring => {
                this.ctx.beginPath();
                tracePath(ring);
                this.ctx.stroke();
            });
        }

        this.ctx.restore();
    }

    // Outline and fill of the segments of a category on the canvas
    static categoryColors(category) {
        const colors = {
            'Profile': { stroke: '#ff6b6b', fill: 'rgba(255, 107, 107, 0.15)' },
            'Application': { stroke: '#ffa500', fill: 'rgba(255, 165, 0, 0.15)' },
            'Handle': { stroke: '#dda0dd', fill: 'rgba(221, 160, 221, 0.15)' },
            'Prospectus': { stroke: '#4ecdc4', fill: 'rgba(78, 205, 196, 0.15)' },
            'Decoration': { stroke: '#ffe66d', fill: 'rgba(255, 230, 109, 0.15)' },
            'Running_Element': { stroke: '#60a5fa', fill: 'rgba(96, 165, 250, 0.15)' },
            'Section': { stroke: '#a8dadc', fill: 'rgba(168, 218, 220, 0.15)' },
            'Detail': { stroke: '#f1a7fe', fill: 'rgba(241, 167, 254, 0.15)' }
        };
        return colors[category] || { stroke: '#00ff00', fill: 'rgba(0, 255, 0, 0.15)' };
    }

    // Add a mask to the saved masks list (called when a segment is added)
    addSavedMask(contours, category, name, segmentId, holes = []) {
        const colors = CanvasManager.categoryColors(category);

        const maskData = {
            contours: contours,
            color: colors.stroke,
            fillColor: colors.fill,
            holes: holes || [],
            category: category,
            name: name,
            segmentId: segmentId
        };

        this.savedMasks.push(maskData);

        this.redraw();
    }

    // Remove a mask from the saved masks list (called when a segment is deleted)
    removeSavedMask(segmentId) {
        console.log('=== REMOVE MASK DEBUG ===');
        console.log('Removing mask for segment ID:', segmentId, 'Type:', typeof segmentId);
        console.log('Masks before filter:', this.savedMasks.length);
        this.savedMasks.forEach((mask, idx) => {
            console.log(`  Mask ${idx}: ID="${mask.segmentId}" (type: ${typeof mask.segmentId}), Name=${mask.name}`);
            console.log(`    String comparison: "${String(mask.segmentId)}" === "${String(segmentId)}" = ${String(mask.segmentId) === String(segmentId)}`);
        });

        // Convert both to string for reliable comparison
        const targetId = String(segmentId);
        const initialLength = this.savedMasks.length;
        this.savedMasks = this.savedMasks.filter(mask => {
            const maskId = String(mask.segmentId);
            const shouldKeep = maskId !== targetId;
            console.log(`  Filtering mask ${maskId}: shouldKeep=${shouldKeep}`);
            return shouldKeep;
        });

        const removedCount = initialLength - this.savedMasks.length;
        console.log(`Removed ${removedCount} mask(s)`);
        console.log('Masks after filter:', this.savedMasks.length);
        this.savedMasks.forEach((mask, idx) => {
            console.log(`  Mask ${idx}: ID=${mask.segmentId}, Name=${mask.name}`);
        });

        // Clear the SVG overlay to ensure we show masks
        this.svgImage = null;

        // Force a complete redraw
        console.log('Forcing complete redraw...');
        this.redraw();
        console.log('=== REMOVE MASK COMPLETE ===');
    }

    // Clear all saved masks (called when deleting segments)
    clearSavedMasks() {
        this.savedMasks = [];
        this.redraw();
    }

    /**
     * Add a mask to the canvas (used when loading saved sessions)
     */
    addMask(contours, color = 'rgba(59, 130, 246, 0.5)') {
        const maskData = {
            contours: contours,
            color: color,
            fillColor: color,
            category: 'Loaded',
            name: 'Loaded Segment'
        };
        this.savedMasks.push(maskData);
    }

    // Clear everything (masks, SVG overlay, rotation center) - used when loading new image
    clearAll() {
        console.log('=== CLEARING ALL CANVAS DATA ===');
        this.savedMasks = [];
        this.svgImage = null;
        this.rotationCenter = null;
        this.previewRotationCenter = null;
        console.log('Cleared: masks, SVG overlay, rotation center');
        this.redraw();
    }

    drawRotationCenter(x, y) {
        this.rotationCenter = { x, y };
        this.redraw();
    }

    clearRotationCenter() {
        this.rotationCenter = null;
        this.redraw();
    }

    drawPointMarker(x, y, label) {
        this.ctx.save();

        const canvasCoords = this.imageToCanvas(x, y);

        // Draw circle
        this.ctx.beginPath();
        this.ctx.arc(canvasCoords.x, canvasCoords.y, 5, 0, 2 * Math.PI);
        this.ctx.fillStyle = label === 1 ? '#00ff00' : '#ff0000';
        this.ctx.fill();
        this.ctx.strokeStyle = '#ffffff';
        this.ctx.lineWidth = 2;
        this.ctx.stroke();

        this.ctx.restore();
    }

    drawRotationCenterMarker(x, y, isPreview = false) {
        const canvasCoords = this.imageToCanvas(x, y);
        const cx = canvasCoords.x;
        const cy = canvasCoords.y;

        this.ctx.save();

        // 1. Projected full-canvas guidelines (vertical & horizontal alignment axes)
        this.ctx.save();
        this.ctx.strokeStyle = isPreview ? 'rgba(239, 68, 68, 0.65)' : 'rgba(220, 38, 38, 0.85)';
        this.ctx.lineWidth = 1.5;
        this.ctx.setLineDash(isPreview ? [5, 5] : [6, 4]);

        // Full vertical projection line across canvas height
        this.ctx.beginPath();
        this.ctx.moveTo(cx, 0);
        this.ctx.lineTo(cx, this.canvas.height);
        this.ctx.stroke();

        // Full horizontal projection line across canvas width
        this.ctx.beginPath();
        this.ctx.moveTo(0, cy);
        this.ctx.lineTo(this.canvas.width, cy);
        this.ctx.stroke();
        this.ctx.restore();

        // 2. Central crosshair target and bullseye
        this.ctx.save();
        this.ctx.strokeStyle = isPreview ? 'rgba(239, 68, 68, 0.85)' : '#dc2626';
        this.ctx.lineWidth = 2;
        this.ctx.setLineDash([]);

        const armSize = 24;

        // Local solid crosshair
        this.ctx.beginPath();
        this.ctx.moveTo(cx, cy - armSize);
        this.ctx.lineTo(cx, cy + armSize);
        this.ctx.moveTo(cx - armSize, cy);
        this.ctx.lineTo(cx + armSize, cy);
        this.ctx.stroke();

        // Target outer ring
        this.ctx.beginPath();
        this.ctx.arc(cx, cy, 10, 0, 2 * Math.PI);
        this.ctx.stroke();

        // Inner solid dot
        this.ctx.beginPath();
        this.ctx.arc(cx, cy, 3.5, 0, 2 * Math.PI);
        this.ctx.fillStyle = isPreview ? 'rgba(239, 68, 68, 0.8)' : '#dc2626';
        this.ctx.fill();

        // Coordinate tooltip badge if preview
        if (isPreview) {
            this.ctx.font = '11px monospace';
            const text = `(${Math.round(x)}, ${Math.round(y)})`;
            const textWidth = this.ctx.measureText(text).width;
            this.ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
            this.ctx.beginPath();
            if (this.ctx.roundRect) {
                this.ctx.roundRect(cx + 10, cy - 22, textWidth + 10, 18, 4);
            } else {
                this.ctx.rect(cx + 10, cy - 22, textWidth + 10, 18);
            }
            this.ctx.fill();
            this.ctx.fillStyle = '#ffffff';
            this.ctx.fillText(text, cx + 15, cy - 9);
        }

        this.ctx.restore();
        this.ctx.restore();
    }

    setMode(mode) {
        this.mode = mode;
        if (mode !== 'rotation' && this.previewRotationCenter) {
            this.previewRotationCenter = null;
            this.redraw();
        }
        this.updateCursor();
    }

    updateCursor() {
        if (this.isDragging) {
            this.canvas.style.cursor = 'grabbing';
        } else {
            switch (this.mode) {
                case 'point':
                    this.canvas.style.cursor = 'crosshair';
                    break;
                case 'box':
                    this.canvas.style.cursor = 'crosshair';
                    break;
                case 'polygon':
                    this.canvas.style.cursor = 'crosshair';
                    break;
                case 'rotation':
                case 'lume':
                    this.canvas.style.cursor = 'crosshair';
                    break;
                default:
                    this.canvas.style.cursor = 'default';
            }
        }
    }

    // Convert canvas coordinates to image coordinates
    canvasToImage(canvasX, canvasY) {
        const imageX = (canvasX - this.offsetX) / this.scale;
        const imageY = (canvasY - this.offsetY) / this.scale;
        return { x: imageX, y: imageY };
    }

    // Convert image coordinates to canvas coordinates
    imageToCanvas(imageX, imageY) {
        const canvasX = imageX * this.scale + this.offsetX;
        const canvasY = imageY * this.scale + this.offsetY;
        return { x: canvasX, y: canvasY };
    }

    getImageCoordinates(e) {
        const rect = this.canvas.getBoundingClientRect();
        const canvasX = e.clientX - rect.left;
        const canvasY = e.clientY - rect.top;
        return this.canvasToImage(canvasX, canvasY);
    }

    // Display SVG content on canvas
    async displaySVG(svgContent) {
        return new Promise((resolve, reject) => {
            try {
                // Create an image from SVG content
                const blob = new Blob([svgContent], { type: 'image/svg+xml' });
                const url = URL.createObjectURL(blob);

                const img = new Image();
                img.onload = () => {
                    // Clear saved masks since we're showing SVG now
                    this.savedMasks = [];

                    // Store the SVG image
                    this.svgImage = img;

                    // Redraw canvas with SVG overlay
                    this.redraw();

                    // Clean up blob URL
                    URL.revokeObjectURL(url);

                    resolve();
                };
                img.onerror = (error) => {
                    console.error('Failed to load SVG as image:', error);
                    URL.revokeObjectURL(url);
                    reject(error);
                };
                img.src = url;
            } catch (error) {
                console.error('Error creating SVG blob:', error);
                reject(error);
            }
        });
    }

    // Clear SVG overlay
    clearSVG() {
        this.svgImage = null;
        this.redraw();
    }

    drawBackground() {
        this.ctx.save();

        // Fill white background
        this.ctx.fillStyle = '#ffffff';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

        // Draw dot grid
        this.ctx.fillStyle = '#e5e5e5'; // Light gray
        const gridSize = 25;
        const dotRadius = 1.5;

        for (let x = gridSize / 2; x < this.canvas.width; x += gridSize) {
            for (let y = gridSize / 2; y < this.canvas.height; y += gridSize) {
                this.ctx.beginPath();
                this.ctx.arc(x, y, dotRadius, 0, Math.PI * 2);
                this.ctx.fill();
            }
        }

        this.ctx.restore();
    }
}
