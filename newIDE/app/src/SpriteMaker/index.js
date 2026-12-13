// @flow
import * as React from 'react';
import { t } from '@lingui/macro';
import { useResponsiveWindowSize } from '../UI/Responsive/ResponsiveWindowMeasurer';
import isUserTyping from '../KeyboardShortcuts/IsUserTyping';
import { type ResourceManagementProps } from '../ResourcesList/ResourceSource';
import SpriteMakerDrawingCanvas, {
  type SpriteMakerTool,
} from './SpriteMakerDrawingCanvas';
import SpriteMakerPreview, {
  useSpriteMakerPlayback,
} from './SpriteMakerPreview';
import {
  type SpriteMakerDocument,
  type SpriteMakerLayer,
  type SpriteMakerPart,
  type SpriteMakerPartTransform,
  createEmptyDocument,
  createEmptyImage,
  createFrame,
  createLayer,
  createPart,
  getAnimationDuration,
  getFrameTime,
  getPartRestTransform,
  loadImage,
  maxDocumentDimension,
  maxPartDimension,
  unserializeDocument,
} from './SpriteMakerTypes';
import {
  createSpriteObjectFromDrawnAsset,
  getSpriteMakerAssetFrameResourceNames,
  listDrawnAssets,
  saveSpriteMakerAsset,
  type SpriteMakerSavedAsset,
} from './SpriteMakerAssetSaver';

type Props = {|
  project: gdProject,
  resourceManagementProps: ResourceManagementProps,
  onProjectModified: () => void,
  /** Image to animate when the editor is opened from the "Animation" asset option. */
  initialImageDataUrl?: ?string,
  /** Shown as a close button when the drawing is opened in the Drawer. */
  onClose?: () => void,
  /** When set, saving the drawing also adds the Sprite object to this container. */
  createObjectIn?: ?gdObjectsContainer,
  /** Called with the name of the object created when saving. */
  onObjectCreated?: (objectName: string) => void,
|};

type Tab = 'draw' | 'parts' | 'animate' | 'library';

const paletteColors = [
  '#ffffff',
  '#000000',
  '#7f8c8d',
  '#c0392b',
  '#e74c3c',
  '#e67e22',
  '#f1c40f',
  '#2ecc71',
  '#27ae60',
  '#1abc9c',
  '#3498db',
  '#2980b9',
  '#9b59b6',
  '#8e44ad',
  '#e84393',
  '#fd79a8',
  '#a0522d',
  '#8b5a2b',
  '#f5deb3',
  '#00ffff',
  '#ff00ff',
  '#808080',
  '#c0c0c0',
  '#2c3e50',
];

const styles = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    flex: 1,
    minHeight: 0,
    minWidth: 0,
    background: '#22252b',
    color: '#e7e9ee',
    overflow: 'hidden',
  },
  header: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    padding: '8px 12px',
    borderBottom: '1px solid #333842',
    background: '#292d34',
  },
  tabsRow: {
    display: 'flex',
    gap: 6,
    padding: '8px 12px 0',
    overflowX: 'auto',
    flexShrink: 0,
  },
  body: {
    flex: 1,
    minHeight: 0,
    overflow: 'auto',
    padding: 12,
  },
  panel: {
    background: '#292d34',
    border: '1px solid #333842',
    borderRadius: 8,
    padding: 10,
  },
  button: {
    background: '#3a4049',
    color: '#e7e9ee',
    border: '1px solid #4a515c',
    borderRadius: 6,
    padding: '7px 11px',
    fontSize: 13,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  primaryButton: {
    background: '#3f8ae0',
    color: '#fff',
    border: '1px solid #3f8ae0',
    borderRadius: 6,
    padding: '7px 11px',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  tabButton: {
    background: 'transparent',
    color: '#b8bfcb',
    border: '1px solid transparent',
    borderBottom: '2px solid transparent',
    padding: '8px 10px',
    fontSize: 13,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  activeTabButton: {
    background: '#292d34',
    color: '#fff',
    border: '1px solid #333842',
    borderBottom: '2px solid #3f8ae0',
    padding: '8px 10px',
    fontSize: 13,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  input: {
    background: '#1d2026',
    color: '#e7e9ee',
    border: '1px solid #414854',
    borderRadius: 5,
    padding: '6px 8px',
    fontSize: 13,
    width: 72,
  },
  listItem: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '6px 8px',
    borderRadius: 6,
    cursor: 'pointer',
    fontSize: 13,
  },
  smallLabel: {
    fontSize: 11,
    color: '#9aa3b0',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
};

const NumberField = ({
  label,
  value,
  onChange,
  step,
  min,
  max,
}: {|
  label: string,
  value: number,
  onChange: number => void,
  step?: number,
  min?: number,
  max?: number,
|}): React.Node => (
  <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
    <span style={styles.smallLabel}>{label}</span>
    <input
      type="number"
      style={styles.input}
      value={Number.isFinite(value) ? value : 0}
      step={step || 1}
      min={min}
      max={max}
      onChange={event => {
        const newValue = parseFloat(event.target.value);
        onChange(isFinite(newValue) ? newValue : 0);
      }}
    />
  </label>
);

const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.min(maximum, Math.max(minimum, value));

/**
 * The 2D Sprite Maker: draw sprites made of separate parts, animate them and
 * save them in the project.
 */
export const SpriteMaker = ({
  project,
  resourceManagementProps,
  onProjectModified,
  initialImageDataUrl,
  onClose,
  createObjectIn,
  onObjectCreated,
}: Props): React.Node => {
  const { isMobile } = useResponsiveWindowSize();
  const [document, setDocument] = React.useState<SpriteMakerDocument>(() =>
    createEmptyDocument('DrawnSprite')
  );
  const [activePartId, setActivePartId] = React.useState<string>(
    document.parts[0].id
  );
  const [activeLayerId, setActiveLayerId] = React.useState<string>(
    document.parts[0].layers[0].id
  );
  const [tool, setTool] = React.useState<SpriteMakerTool>('pencil');
  const [color, setColor] = React.useState<string>('#ffffff');
  const [brushSize, setBrushSize] = React.useState<number>(6);
  const [brushOpacity, setBrushOpacity] = React.useState<number>(1);
  const [zoom, setZoom] = React.useState<number>(2);
  const [tab, setTab] = React.useState<Tab>('draw');
  const [selectedFrameIndex, setSelectedFrameIndex] = React.useState<number>(0);
  const [undoStack, setUndoStack] = React.useState<Array<string>>([]);
  const [redoStack, setRedoStack] = React.useState<Array<string>>([]);
  const [statusMessage, setStatusMessage] = React.useState<string>('');
  const [isSaving, setIsSaving] = React.useState<boolean>(false);
  const [savedAsset, setSavedAsset] = React.useState<?SpriteMakerSavedAsset>(
    null
  );
  const [libraryRefreshId, setLibraryRefreshId] = React.useState<number>(0);
  const playback = useSpriteMakerPlayback(document);

  const activePart =
    document.parts.find(part => part.id === activePartId) || document.parts[0];
  const activeLayer =
    activePart.layers.find(layer => layer.id === activeLayerId) ||
    activePart.layers[0];

  const previewTimeInSeconds = playback.isPlaying
    ? playback.timeInSeconds
    : getFrameTime(document, selectedFrameIndex);

  // Open an image chosen from the asset bar, ready to be animated.
  React.useEffect(
    () => {
      if (!initialImageDataUrl) return;
      let cancelled = false;
      loadImage(initialImageDataUrl)
        .then(image => {
          if (cancelled) return;
          const width = clamp(Math.round(image.width), 1, maxPartDimension);
          const height = clamp(Math.round(image.height), 1, maxPartDimension);
          const part = createPart('Image', width, height);
          const layer = { ...part.layers[0], image: initialImageDataUrl };
          const imagePart = {
            ...part,
            // Center the image in the drawing canvas.
            x: Math.round(width / 2),
            y: Math.round(height / 2),
            layers: [layer],
          };
          const newDocument: SpriteMakerDocument = {
            ...createEmptyDocument('AnimatedSprite'),
            width,
            height,
            parts: [imagePart],
            frames: [],
          };
          newDocument.frames = [createFrame(newDocument)];
          setDocument(newDocument);
          setActivePartId(imagePart.id);
          setActiveLayerId(layer.id);
          setSelectedFrameIndex(0);
          setTab('animate');
          setStatusMessage(
            'Image loaded: add key frames to animate it, then save it in the project.'
          );
        })
        .catch(error => {
          console.error('Unable to open the image to animate:', error);
          setStatusMessage('This image could not be opened.');
        });
      return () => {
        cancelled = true;
      };
    },
    [initialImageDataUrl]
  );

  const markModified = React.useCallback(
    () => {
      // The drawing is saved in the project resources: the project is
      // considered modified as soon as something changes.
      setSavedAsset(null);
      onProjectModified();
    },
    [onProjectModified]
  );

  const pushHistory = React.useCallback(
    (documentToSave: SpriteMakerDocument) => {
      setUndoStack(previousStack =>
        [...previousStack, JSON.stringify(documentToSave)].slice(-30)
      );
      setRedoStack([]);
      markModified();
    },
    [markModified]
  );

  const commitDocument = React.useCallback(
    (newDocument: SpriteMakerDocument) => {
      pushHistory(document);
      setDocument(newDocument);
    },
    [document, pushHistory]
  );

  const undo = React.useCallback(
    () => {
      if (!undoStack.length) return;
      const previousDocument = undoStack[undoStack.length - 1];
      const parsedDocument: ?SpriteMakerDocument = unserializeDocument(
        JSON.stringify({ spriteMaker: JSON.parse(previousDocument) })
      );
      setUndoStack(undoStack.slice(0, -1));
      setRedoStack([...redoStack, JSON.stringify(document)]);
      if (parsedDocument) {
        setDocument(parsedDocument);
        const part =
          parsedDocument.parts.find(part => part.id === activePartId) ||
          parsedDocument.parts[0];
        setActivePartId(part.id);
        setActiveLayerId(part.layers[0].id);
      }
      markModified();
    },
    [undoStack, redoStack, document, activePartId, markModified]
  );

  const redo = React.useCallback(
    () => {
      if (!redoStack.length) return;
      const nextDocument = redoStack[redoStack.length - 1];
      const parsedDocument: ?SpriteMakerDocument = unserializeDocument(
        JSON.stringify({ spriteMaker: JSON.parse(nextDocument) })
      );
      setRedoStack(redoStack.slice(0, -1));
      setUndoStack([...undoStack, JSON.stringify(document)]);
      if (parsedDocument) {
        setDocument(parsedDocument);
        const part =
          parsedDocument.parts.find(part => part.id === activePartId) ||
          parsedDocument.parts[0];
        setActivePartId(part.id);
        setActiveLayerId(part.layers[0].id);
      }
      markModified();
    },
    [redoStack, undoStack, document, activePartId, markModified]
  );

  React.useEffect(
    () => {
      const onKeyDown = (event: KeyboardEvent) => {
        if (
          isUserTyping(event) ||
          !(event.ctrlKey || event.metaKey) ||
          event.key.toLowerCase() !== 'z'
        ) {
          return;
        }
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    },
    [undo, redo]
  );

  const updatePart = React.useCallback(
    (
      partId: string,
      update: (part: SpriteMakerPart) => SpriteMakerPart,
      options?: {| withHistory?: boolean |}
    ) => {
      const newDocument = {
        ...document,
        parts: document.parts.map(part =>
          part.id === partId ? update(part) : part
        ),
      };
      if (options && options.withHistory === false) setDocument(newDocument);
      else commitDocument(newDocument);
    },
    [document, commitDocument]
  );

  const updateActivePart = React.useCallback(
    (update: (part: SpriteMakerPart) => SpriteMakerPart) => {
      updatePart(activePart.id, update);
    },
    [updatePart, activePart.id]
  );

  const updateActivePartTransform = React.useCallback(
    (transform: $Shape<SpriteMakerPartTransform>) => {
      let frameIndex = selectedFrameIndex;
      if (!document.frames.length) return;
      if (frameIndex >= document.frames.length) frameIndex = 0;
      const frames = document.frames.map((frame, index) => {
        if (index !== frameIndex) return frame;
        const currentTransform =
          frame.transforms[activePart.id] || getPartRestTransform(activePart);
        return {
          ...frame,
          transforms: {
            ...frame.transforms,
            [activePart.id]: { ...currentTransform, ...transform },
          },
        };
      });
      commitDocument({ ...document, frames });
    },
    [document, selectedFrameIndex, activePart, commitDocument]
  );

  const currentPartTransform = React.useMemo(
    () => {
      const frame =
        document.frames[
          Math.min(document.frames.length - 1, selectedFrameIndex)
        ];
      if (!frame) return getPartRestTransform(activePart);
      return (
        frame.transforms[activePart.id] || getPartRestTransform(activePart)
      );
    },
    [document.frames, selectedFrameIndex, activePart]
  );

  const addPart = () => {
    const part = createPart('Part ' + (document.parts.length + 1));
    const newDocument = {
      ...document,
      parts: [...document.parts, part],
      frames: document.frames.map(frame => ({
        ...frame,
        transforms: {
          ...frame.transforms,
          [part.id]: getPartRestTransform(part),
        },
      })),
    };
    commitDocument(newDocument);
    setActivePartId(part.id);
    setActiveLayerId(part.layers[0].id);
    setTab('draw');
  };

  const duplicatePart = () => {
    const sourcePart = activePart;
    const part: SpriteMakerPart = {
      ...sourcePart,
      id: sourcePart.id + '-copy-' + Date.now().toString(36),
      name: sourcePart.name + ' copy',
      layers: sourcePart.layers.map(layer => ({
        ...layer,
        id: layer.id + '-copy-' + Date.now().toString(36),
      })),
    };
    const newDocument = {
      ...document,
      parts: [...document.parts, part],
      frames: document.frames.map(frame => ({
        ...frame,
        transforms: {
          ...frame.transforms,
          [part.id]: frame.transforms[sourcePart.id]
            ? { ...frame.transforms[sourcePart.id] }
            : getPartRestTransform(part),
        },
      })),
    };
    commitDocument(newDocument);
    setActivePartId(part.id);
    setActiveLayerId(part.layers[0].id);
  };

  const deletePart = () => {
    if (document.parts.length <= 1) return;
    const newParts = document.parts.filter(part => part.id !== activePart.id);
    const newDocument = {
      ...document,
      parts: newParts,
      frames: document.frames.map(frame => {
        const transforms = { ...frame.transforms };
        delete transforms[activePart.id];
        return { ...frame, transforms };
      }),
    };
    commitDocument(newDocument);
    setActivePartId(newParts[0].id);
    setActiveLayerId(newParts[0].layers[0].id);
  };

  const addLayer = () => {
    const layer = createLayer(
      activePart.width,
      activePart.height,
      'Layer ' + (activePart.layers.length + 1)
    );
    updateActivePart(part => ({ ...part, layers: [...part.layers, layer] }));
    setActiveLayerId(layer.id);
  };

  const deleteLayer = () => {
    if (activePart.layers.length <= 1) return;
    const remainingLayers = activePart.layers.filter(
      layer => layer.id !== activeLayer.id
    );
    updateActivePart(part => ({ ...part, layers: remainingLayers }));
    setActiveLayerId(remainingLayers[remainingLayers.length - 1].id);
  };

  const moveLayer = (direction: -1 | 1) => {
    const index = activePart.layers.findIndex(
      layer => layer.id === activeLayer.id
    );
    const newIndex = index + direction;
    if (newIndex < 0 || newIndex >= activePart.layers.length) return;
    const layers = [...activePart.layers];
    const [layer] = layers.splice(index, 1);
    layers.splice(newIndex, 0, layer);
    updateActivePart(part => ({ ...part, layers }));
  };

  const updateLayer = (
    update: (layer: SpriteMakerLayer) => SpriteMakerLayer
  ) => {
    updateActivePart(part => ({
      ...part,
      layers: part.layers.map(layer =>
        layer.id === activeLayer.id ? update(layer) : layer
      ),
    }));
  };

  const setLayerImage = (image: string) => {
    updateActivePart(part => ({
      ...part,
      layers: part.layers.map(layer =>
        layer.id === activeLayer.id ? { ...layer, image } : layer
      ),
    }));
  };

  const addFrame = () => {
    const frame = createFrame(document);
    const insertionIndex = Math.min(
      document.frames.length,
      selectedFrameIndex + 1
    );
    const frames = [...document.frames];
    frames.splice(insertionIndex, 0, frame);
    commitDocument({ ...document, frames });
    setSelectedFrameIndex(insertionIndex);
  };

  const duplicateFrame = () => {
    const sourceFrame = document.frames[selectedFrameIndex];
    if (!sourceFrame) return;
    const transforms = {};
    Object.keys(sourceFrame.transforms).forEach(partId => {
      transforms[partId] = { ...sourceFrame.transforms[partId] };
    });
    const frames = [...document.frames];
    frames.splice(selectedFrameIndex + 1, 0, { transforms });
    commitDocument({ ...document, frames });
    setSelectedFrameIndex(selectedFrameIndex + 1);
  };

  const deleteFrame = () => {
    if (document.frames.length <= 1) return;
    const frames = document.frames.filter(
      (frame, index) => index !== selectedFrameIndex
    );
    commitDocument({ ...document, frames });
    setSelectedFrameIndex(
      Math.max(0, Math.min(selectedFrameIndex, frames.length - 1))
    );
  };

  const startNewDrawing = () => {
    const newDocument = createEmptyDocument('DrawnSprite');
    pushHistory(document);
    setDocument(newDocument);
    setActivePartId(newDocument.parts[0].id);
    setActiveLayerId(newDocument.parts[0].layers[0].id);
    setSelectedFrameIndex(0);
    setStatusMessage('');
  };

  const onSave = async () => {
    if (isSaving) return;
    setIsSaving(true);
    setStatusMessage('Saving...');
    try {
      const saved = await saveSpriteMakerAsset({ project, document });
      setSavedAsset(saved);
      resourceManagementProps.onNewResourcesAdded();
      onProjectModified();
      setLibraryRefreshId(libraryRefreshId + 1);
      if (createObjectIn) {
        // The Drawer saves the drawing and adds it to the scene as a Sprite
        // object, with all its animated frames.
        const objectName = createSpriteObjectFromDrawnAsset({
          project,
          assetName: saved.assetName,
          frameResourceNames: saved.frameResourceNames,
          animationName: document.animationName,
          fps: document.fps,
          objectsContainer: createObjectIn,
        });
        if (objectName) {
          onProjectModified();
          if (onObjectCreated) onObjectCreated(objectName);
          setStatusMessage(
            `Saved "${saved.assetName}" and added the Sprite object "${objectName}" to the scene.`
          );
        }
      } else {
        setStatusMessage(
          `Saved "${saved.assetName}" with ${
            saved.exportedFrameCount
          } frame(s) in the project assets.`
        );
      }
    } catch (error) {
      console.error('Unable to save the drawing:', error);
      setStatusMessage('The drawing could not be saved.');
    }
    setIsSaving(false);
  };

  const onCreateSpriteObject = () => {
    if (!savedAsset) {
      setStatusMessage('Save the drawing first to create a Sprite object.');
      return;
    }
    const objectName = createSpriteObjectFromDrawnAsset({
      project,
      assetName: savedAsset.assetName,
      frameResourceNames: savedAsset.frameResourceNames,
      animationName: document.animationName,
      fps: document.fps,
    });
    if (objectName) {
      onProjectModified();
      setStatusMessage(
        `Sprite object "${objectName}" added to the global objects.`
      );
    }
  };

  const onOpenDrawnAsset = (resourceMetadata: string) => {
    const documentToOpen = unserializeDocument(resourceMetadata);
    if (!documentToOpen) return;
    pushHistory(document);
    setDocument(documentToOpen);
    setActivePartId(documentToOpen.parts[0].id);
    setActiveLayerId(documentToOpen.parts[0].layers[0].id);
    setSelectedFrameIndex(0);
    setTab('draw');
    setStatusMessage(`Opened "${documentToOpen.name}".`);
  };

  const onAddExistingDrawnAssetToGame = (
    assetName: string,
    documentId: string
  ) => {
    const frameResourceNames = getSpriteMakerAssetFrameResourceNames(
      project,
      documentId
    );
    if (!frameResourceNames.length) {
      setStatusMessage('This drawing has no frames saved in the project.');
      return;
    }
    const objectName = createSpriteObjectFromDrawnAsset({
      project,
      assetName,
      frameResourceNames,
      animationName: document.animationName,
      fps: document.fps,
    });
    if (objectName) {
      onProjectModified();
      setStatusMessage(
        `Sprite object "${objectName}" added to the global objects.`
      );
    }
  };

  const drawnAssets = React.useMemo(
    () => listDrawnAssets(project),
    // Refresh the list when the project or the saved assets change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, libraryRefreshId]
  );

  const renderToolbar = () => (
    <div style={styles.header}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={styles.smallLabel}>Name</span>
        <input
          style={{ ...styles.input, width: 160 }}
          value={document.name}
          onChange={event =>
            setDocument({ ...document, name: event.target.value })
          }
          onBlur={() => markModified()}
        />
      </label>
      <button
        type="button"
        style={styles.button}
        onClick={startNewDrawing}
        title={t`Start a new drawing`}
      >
        New
      </button>
      <button
        type="button"
        style={styles.primaryButton}
        onClick={onSave}
        disabled={isSaving}
      >
        {isSaving ? 'Saving...' : 'Save to project'}
      </button>
      <button
        type="button"
        style={styles.button}
        onClick={onCreateSpriteObject}
        title={t`Create a Sprite object using the saved frames`}
      >
        Add Sprite object
      </button>
      <button
        type="button"
        style={styles.button}
        onClick={undo}
        disabled={!undoStack.length}
        title={t`Undo (Ctrl+Z)`}
      >
        Undo
      </button>
      <button
        type="button"
        style={styles.button}
        onClick={redo}
        disabled={!redoStack.length}
        title={t`Redo (Ctrl+Shift+Z)`}
      >
        Redo
      </button>
      {onClose && (
        <button
          type="button"
          style={styles.button}
          onClick={onClose}
          title={t`Close the Drawer`}
        >
          Close
        </button>
      )}
      {statusMessage && (
        <span
          style={{ fontSize: 12, color: '#8fd18f', flex: 1, minWidth: 120 }}
        >
          {statusMessage}
        </span>
      )}
    </div>
  );

  const renderTabs = () => (
    <div style={styles.tabsRow}>
      {[
        { id: 'draw', label: 'Draw' },
        { id: 'parts', label: 'Parts & joints' },
        { id: 'animate', label: 'Animate' },
        { id: 'library', label: 'Drawn assets' },
      ].map(({ id, label }) => (
        <button
          key={id}
          type="button"
          style={tab === id ? styles.activeTabButton : styles.tabButton}
          onClick={() => setTab(((id: any): Tab))}
        >
          {label}
        </button>
      ))}
    </div>
  );

  const renderDrawTab = () => (
    <div
      style={{
        display: 'flex',
        flexDirection: isMobile ? 'column' : 'row',
        gap: 12,
        alignItems: 'flex-start',
      }}
    >
      <div style={{ ...styles.panel, flex: 1, minWidth: 0 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 6,
            marginBottom: 10,
          }}
        >
          {[
            { id: 'pencil', label: 'Pencil' },
            { id: 'eraser', label: 'Eraser' },
            { id: 'fill', label: 'Fill' },
            { id: 'blur', label: 'Blur' },
            { id: 'picker', label: 'Picker' },
            { id: 'select', label: 'Select' },
          ].map(({ id, label }) => (
            <button
              key={id}
              type="button"
              style={
                tool === id
                  ? { ...styles.button, borderColor: '#3f8ae0', color: '#fff' }
                  : styles.button
              }
              onClick={() => setTool(((id: any): SpriteMakerTool))}
            >
              {label}
            </button>
          ))}
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 12,
            }}
          >
            Color
            <input
              type="color"
              value={color.startsWith('#') ? color : '#ffffff'}
              onChange={event => setColor(event.target.value)}
              style={{
                width: 36,
                height: 30,
                background: 'none',
                border: 'none',
              }}
            />
          </label>
          <NumberField
            label="Brush"
            value={brushSize}
            min={1}
            max={128}
            onChange={value => setBrushSize(clamp(value, 1, 128))}
          />
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 12,
            }}
            title={t`Opacity of the brush, the fill and the blur`}
          >
            Opacity
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={brushOpacity}
              style={{ width: 72 }}
              onChange={event =>
                setBrushOpacity(parseFloat(event.target.value))
              }
            />
            {Math.round(brushOpacity * 100)}%
          </label>
          <button
            type="button"
            style={styles.button}
            onClick={() => {
              const canvas = document.createElement('canvas');
              canvas.width = Math.max(1, Math.round(activePart.width));
              canvas.height = Math.max(1, Math.round(activePart.height));
              const context = canvas.getContext('2d');
              if (!context) return;
              context.fillStyle = color;
              context.fillRect(0, 0, canvas.width, canvas.height);
              updateLayer(layer => ({
                ...layer,
                image: canvas.toDataURL('image/png'),
              }));
            }}
            title={t`Fill the whole layer with the current color`}
          >
            Fill background
          </button>
          <button
            type="button"
            style={styles.button}
            onClick={() => setZoom(clamp(zoom / 1.5, 0.25, 8))}
            title={t`Zoom out`}
          >
            -
          </button>
          <span style={{ fontSize: 12, alignSelf: 'center' }}>
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            style={styles.button}
            onClick={() => setZoom(clamp(zoom * 1.5, 0.25, 8))}
            title={t`Zoom in`}
          >
            +
          </button>
          <button
            type="button"
            style={styles.button}
            onClick={() => {
              updateLayer(layer => ({
                ...layer,
                image: createEmptyImage(activePart.width, activePart.height),
              }));
            }}
            title={t`Erase the whole layer`}
          >
            Clear layer
          </button>
        </div>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 4,
            marginBottom: 10,
            padding: 6,
            background: '#1d2026',
            borderRadius: 6,
          }}
        >
          {paletteColors.map(paletteColor => (
            <button
              key={paletteColor}
              type="button"
              onClick={() => setColor(paletteColor)}
              title={paletteColor}
              style={{
                width: 24,
                height: 24,
                background: paletteColor,
                border:
                  color === paletteColor ? '2px solid #3f8ae0' : '1px solid #555b64',
                borderRadius: 4,
                cursor: 'pointer',
              }}
            />
          ))}
        </div>
        <div style={{ overflow: 'auto', textAlign: 'center' }}>
          <div style={{ display: 'inline-block', textAlign: 'left' }}>
            <SpriteMakerDrawingCanvas
              part={activePart}
              layer={activeLayer}
              tool={tool}
              color={color}
              brushSize={brushSize}
              brushOpacity={brushOpacity}
              zoom={zoom}
              onLayerImageChanged={setLayerImage}
              onColorPicked={pickedColor => {
                setColor(pickedColor);
                setTool('pencil');
              }}
              onInteractionStart={() => {}}
            />
          </div>
        </div>
        <div style={{ marginTop: 8, fontSize: 12, color: '#9aa3b0' }}>
          Drawing part "{activePart.name}", layer "{activeLayer.name}" (
          {activePart.width}×{activePart.height} px).
        </div>
      </div>
      <div
        style={{
          ...styles.panel,
          width: isMobile ? '100%' : 240,
          flexShrink: 0,
        }}
      >
        <div style={styles.smallLabel}>Document size</div>
        <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
          <NumberField
            label="Width"
            value={document.width}
            min={1}
            max={maxDocumentDimension}
            onChange={value =>
              setDocument({
                ...document,
                width: clamp(Math.round(value), 1, maxDocumentDimension),
              })
            }
          />
          <NumberField
            label="Height"
            value={document.height}
            min={1}
            max={maxDocumentDimension}
            onChange={value =>
              setDocument({
                ...document,
                height: clamp(Math.round(value), 1, maxDocumentDimension),
              })
            }
          />
        </div>
        <div style={styles.smallLabel}>Layers</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {activePart.layers
            .slice()
            .reverse()
            .map(layer => (
              <div
                key={layer.id}
                style={{
                  ...styles.listItem,
                  background:
                    layer.id === activeLayer.id ? '#353c47' : 'transparent',
                }}
                onClick={() => setActiveLayerId(layer.id)}
              >
                <input
                  type="checkbox"
                  checked={layer.visible}
                  onChange={event => {
                    updateActivePart(part => ({
                      ...part,
                      layers: part.layers.map(partLayer =>
                        partLayer.id === layer.id
                          ? { ...partLayer, visible: event.target.checked }
                          : partLayer
                      ),
                    }));
                  }}
                  title={t`Show or hide the layer`}
                />
                <span
                  style={{
                    flex: 1,
                    textDecoration: layer.visible ? 'none' : 'line-through',
                  }}
                >
                  {layer.name}
                </span>
              </div>
            ))}
        </div>
        <input
          style={{ ...styles.input, width: '100%', marginTop: 8 }}
          value={activeLayer.name}
          onChange={event => {
            const newName = event.target.value;
            updateActivePart(part => ({
              ...part,
              layers: part.layers.map(layer =>
                layer.id === activeLayer.id
                  ? { ...layer, name: newName }
                  : layer
              ),
            }));
          }}
          placeholder={t`Layer name`}
        />
        <div
          style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}
        >
          <button type="button" style={styles.button} onClick={addLayer}>
            Add
          </button>
          <button
            type="button"
            style={styles.button}
            onClick={() => moveLayer(1)}
            title={t`Move the layer up`}
          >
            Up
          </button>
          <button
            type="button"
            style={styles.button}
            onClick={() => moveLayer(-1)}
            title={t`Move the layer down`}
          >
            Down
          </button>
          <button type="button" style={styles.button} onClick={deleteLayer}>
            Delete
          </button>
        </div>
        <div style={{ marginTop: 10 }}>
          <div style={styles.smallLabel}>Layer opacity</div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={activeLayer.opacity}
            style={{ width: '100%' }}
            onChange={event => {
              const opacity = parseFloat(event.target.value);
              updateActivePart(part => ({
                ...part,
                layers: part.layers.map(layer =>
                  layer.id === activeLayer.id ? { ...layer, opacity } : layer
                ),
              }));
            }}
          />
        </div>
      </div>
    </div>
  );

  const renderPartsTab = () => (
    <div
      style={{
        display: 'flex',
        flexDirection: isMobile ? 'column' : 'row',
        gap: 12,
        alignItems: 'flex-start',
      }}
    >
      <div
        style={{
          ...styles.panel,
          width: isMobile ? '100%' : 260,
          flexShrink: 0,
        }}
      >
        <div style={styles.smallLabel}>Parts</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {document.parts.map(part => (
            <div
              key={part.id}
              style={{
                ...styles.listItem,
                background:
                  part.id === activePart.id ? '#353c47' : 'transparent',
              }}
              onClick={() => {
                setActivePartId(part.id);
                setActiveLayerId(part.layers[0].id);
              }}
            >
              <span style={{ flex: 1 }}>{part.name}</span>
              <span style={{ fontSize: 11, color: '#9aa3b0' }}>
                {part.width}×{part.height}
              </span>
            </div>
          ))}
        </div>
        <div
          style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}
        >
          <button type="button" style={styles.button} onClick={addPart}>
            Add part
          </button>
          <button type="button" style={styles.button} onClick={duplicatePart}>
            Duplicate
          </button>
          <button
            type="button"
            style={styles.button}
            onClick={deletePart}
            disabled={document.parts.length <= 1}
          >
            Delete
          </button>
        </div>
      </div>
      <div style={{ ...styles.panel, flex: 1, minWidth: 0 }}>
        <div style={styles.smallLabel}>Selected part</div>
        <input
          style={{ ...styles.input, width: '100%', marginBottom: 10 }}
          value={activePart.name}
          onChange={event => {
            const newName = event.target.value;
            updateActivePart(part => ({ ...part, name: newName }));
          }}
        />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <NumberField
            label="Joint X (px)"
            value={activePart.pivotX}
            min={0}
            max={activePart.width}
            onChange={value =>
              updateActivePart(part => ({
                ...part,
                pivotX: clamp(value, 0, part.width),
              }))
            }
          />
          <NumberField
            label="Joint Y (px)"
            value={activePart.pivotY}
            min={0}
            max={activePart.height}
            onChange={value =>
              updateActivePart(part => ({
                ...part,
                pivotY: clamp(value, 0, part.height),
              }))
            }
          />
          <NumberField
            label="Position X"
            value={currentPartTransform.x}
            onChange={value => updateActivePartTransform({ x: value })}
          />
          <NumberField
            label="Position Y"
            value={currentPartTransform.y}
            onChange={value => updateActivePartTransform({ y: value })}
          />
          <NumberField
            label="Rotation (°)"
            value={currentPartTransform.rotation}
            step={5}
            onChange={value => updateActivePartTransform({ rotation: value })}
          />
        </div>
        <div style={{ marginTop: 12 }}>
          <div style={styles.smallLabel}>Position and rotation preview</div>
          <SpriteMakerPreview
            document={document}
            timeInSeconds={previewTimeInSeconds}
            width={Math.min(420, document.width * 2)}
            height={320}
          />
        </div>
        <div style={{ marginTop: 10, fontSize: 12, color: '#9aa3b0' }}>
          The joint is the point the part rotates around in the animation.
          Position and rotation are those of the selected key frame.
        </div>
      </div>
    </div>
  );

  const renderAnimateTab = () => (
    <div
      style={{
        display: 'flex',
        flexDirection: isMobile ? 'column' : 'row',
        gap: 12,
        alignItems: 'flex-start',
      }}
    >
      <div style={{ ...styles.panel, flex: 1, minWidth: 0 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'center',
            marginBottom: 10,
          }}
        >
          <button
            type="button"
            style={styles.primaryButton}
            onClick={() => playback.setIsPlaying(!playback.isPlaying)}
          >
            {playback.isPlaying ? 'Pause' : 'Play'}
          </button>
          <NumberField
            label="Speed (fps)"
            value={document.fps}
            min={1}
            max={60}
            onChange={value =>
              setDocument({ ...document, fps: clamp(Math.round(value), 1, 60) })
            }
          />
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span style={styles.smallLabel}>Animation name</span>
            <input
              style={{ ...styles.input, width: 120 }}
              value={document.animationName}
              onChange={event =>
                setDocument({ ...document, animationName: event.target.value })
              }
            />
          </label>
          <span style={{ fontSize: 12, color: '#9aa3b0' }}>
            {getAnimationDuration(document).toFixed(2)}s
          </span>
        </div>
        <div
          style={{
            background: '#1e2026',
            borderRadius: 8,
            padding: 8,
            display: 'inline-block',
          }}
        >
          <SpriteMakerPreview
            document={document}
            timeInSeconds={previewTimeInSeconds}
            width={Math.min(480, document.width * 2)}
            height={340}
          />
        </div>
        <div style={{ marginTop: 10 }}>
          <div style={styles.smallLabel}>Key frames</div>
          <div
            style={{
              display: 'flex',
              gap: 6,
              overflowX: 'auto',
              paddingBottom: 4,
            }}
          >
            {document.frames.map((frame, index) => (
              <button
                key={index}
                type="button"
                style={{
                  ...styles.button,
                  minWidth: 44,
                  borderColor:
                    index === selectedFrameIndex ? '#3f8ae0' : '#4a515c',
                  color: index === selectedFrameIndex ? '#fff' : '#b8bfcb',
                }}
                onClick={() => {
                  setSelectedFrameIndex(index);
                  playback.setIsPlaying(false);
                }}
              >
                {index + 1}
              </button>
            ))}
          </div>
          <div
            style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}
          >
            <button type="button" style={styles.button} onClick={addFrame}>
              Add key frame
            </button>
            <button
              type="button"
              style={styles.button}
              onClick={duplicateFrame}
            >
              Duplicate
            </button>
            <button
              type="button"
              style={styles.button}
              onClick={deleteFrame}
              disabled={document.frames.length <= 1}
            >
              Delete
            </button>
          </div>
        </div>
        <div style={{ marginTop: 12, fontSize: 12, color: '#9aa3b0' }}>
          Select a key frame, choose a part in the "Parts & joints" tab and
          change its rotation or position: the frames in between are
          interpolated automatically.
        </div>
      </div>
      <div
        style={{
          ...styles.panel,
          width: isMobile ? '100%' : 260,
          flexShrink: 0,
        }}
      >
        <div style={styles.smallLabel}>Tracks</div>
        {document.parts.map(part => {
          const frame = document.frames[selectedFrameIndex];
          const transform =
            (frame && frame.transforms[part.id]) || getPartRestTransform(part);
          return (
            <div
              key={part.id}
              style={{
                ...styles.listItem,
                flexDirection: 'column',
                alignItems: 'stretch',
                background:
                  part.id === activePart.id ? '#353c47' : 'transparent',
              }}
              onClick={() => setActivePartId(part.id)}
            >
              <span style={{ fontWeight: 600 }}>{part.name}</span>
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  value={transform.rotation}
                  style={{ flex: 1 }}
                  onChange={event => {
                    setActivePartId(part.id);
                    const rotation = parseFloat(event.target.value);
                    const frames = document.frames.map((currentFrame, index) =>
                      index === selectedFrameIndex
                        ? {
                            ...currentFrame,
                            transforms: {
                              ...currentFrame.transforms,
                              [part.id]: { ...transform, rotation },
                            },
                          }
                        : currentFrame
                    );
                    setDocument({ ...document, frames });
                  }}
                  onMouseUp={() => markModified()}
                  onTouchEnd={() => markModified()}
                />
                <span style={{ fontSize: 11, width: 42, textAlign: 'right' }}>
                  {Math.round(transform.rotation)}°
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  const renderLibraryTab = () => (
    <div style={styles.panel}>
      <div style={styles.smallLabel}>Drawn assets of the project</div>
      {drawnAssets.length === 0 ? (
        <div style={{ fontSize: 13, color: '#9aa3b0' }}>
          Save a drawing to see it here. Saved drawings are also listed in the
          "Drawn" section of the asset browser.
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
            gap: 10,
          }}
        >
          {drawnAssets.map(asset => {
            const resource = project
              .getResourcesManager()
              .getResource(asset.resourceName);
            return (
              <div
                key={asset.resourceName}
                style={{
                  background: '#1e2026',
                  borderRadius: 8,
                  padding: 8,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div
                  style={{
                    height: 96,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background:
                      'repeating-conic-gradient(#2b2f36 0% 25%, #353a43 0% 50%) 50% / 12px 12px',
                    borderRadius: 6,
                    overflow: 'hidden',
                  }}
                >
                  <img
                    src={resource.getFile()}
                    alt={asset.document.name}
                    style={{ maxWidth: '100%', maxHeight: '100%' }}
                  />
                </div>
                <span style={{ fontSize: 13 }}>{asset.document.name}</span>
                <span style={{ fontSize: 11, color: '#9aa3b0' }}>
                  {asset.document.parts.length} part(s),{' '}
                  {asset.document.frames.length} key frame(s)
                </span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    style={styles.button}
                    onClick={() => onOpenDrawnAsset(resource.getMetadata())}
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    style={styles.button}
                    onClick={() =>
                      onAddExistingDrawnAssetToGame(
                        asset.document.name,
                        asset.document.id
                      )
                    }
                  >
                    Add to game
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div style={styles.container}>
      {renderToolbar()}
      {renderTabs()}
      <div style={styles.body}>
        {tab === 'draw' && renderDrawTab()}
        {tab === 'parts' && renderPartsTab()}
        {tab === 'animate' && renderAnimateTab()}
        {tab === 'library' && renderLibraryTab()}
      </div>
    </div>
  );
};

export default SpriteMaker;
