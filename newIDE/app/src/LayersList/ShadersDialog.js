// @flow
import * as React from 'react';
import { Trans } from '@lingui/macro';
import { makeStyles } from '@material-ui/core/styles';
import ButtonBase from '@material-ui/core/ButtonBase';
import Dialog from '../UI/Dialog';
import FlatButton from '../UI/FlatButton';
import Checkbox from '../UI/Checkbox';
import Text from '../UI/Text';
import ScrollView from '../UI/ScrollView';
import { ResponsiveLineStackLayout } from '../UI/Layout';
import { Column } from '../UI/Grid';
import { useResponsiveWindowSize } from '../UI/Responsive/ResponsiveWindowMeasurer';
import { enumerateEffectsMetadata } from '../EffectsList/EnumerateEffects';
import {
  SHADER_PRESETS,
  applyShaderPresetToLayer,
  layerShadersUseHalfResolution,
  removeShaderFromLayer,
  setLayerShadersHalfResolution,
  type ShaderPreset,
} from './ShaderPresets';

const useStyles = makeStyles(theme => ({
  riseIn: {
    animation: '$riseUp 280ms cubic-bezier(0.2, 0.85, 0.25, 1)',
  },
  '@keyframes riseUp': {
    from: {
      transform: 'translateY(56px) scale(0.98)',
      opacity: 0,
    },
    to: {
      transform: 'translateY(0) scale(1)',
      opacity: 1,
    },
  },
  columnHeader: {
    display: 'flex',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginBottom: 8,
    paddingBottom: 6,
    borderBottom: `1px solid ${theme.palette.divider}`,
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))',
    gap: 10,
  },
  card: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'stretch',
    textAlign: 'left',
    padding: 10,
    borderRadius: 6,
    border: `1px solid ${theme.palette.divider}`,
    backgroundColor: theme.palette.background.paper,
    transition: 'transform 120ms ease, box-shadow 120ms ease',
    '&:hover': {
      transform: 'translateY(-2px)',
      boxShadow: theme.shadows[3],
    },
    '&$cardDisabled': {
      opacity: 0.45,
      cursor: 'not-allowed',
      transform: 'none',
      boxShadow: 'none',
    },
  },
  cardDisabled: {},
  halfResolutionRow: {
    marginBottom: 12,
    padding: 10,
    borderRadius: 6,
    border: `1px solid ${theme.palette.divider}`,
    backgroundColor: theme.palette.background.paper,
  },
  swatch: {
    height: 34,
    borderRadius: 4,
    marginBottom: 8,
    border: `1px solid ${theme.palette.divider}`,
  },
  note: {
    marginBottom: 10,
  },
}));

type ShaderCardProps = {|
  preset: ShaderPreset,
  disabled: boolean,
  onChoose: () => void,
|};

const ShaderCard = ({ preset, disabled, onChoose }: ShaderCardProps) => {
  const classes = useStyles();
  return (
    <ButtonBase
      className={
        disabled ? `${classes.card} ${classes.cardDisabled}` : classes.card
      }
      disabled={disabled}
      onClick={onChoose}
      aria-label={`Apply the shader ${preset.name}`}
    >
      <div
        className={classes.swatch}
        style={{ background: preset.swatch }}
        aria-hidden
      />
      <Text size="block-title" noMargin>
        {preset.name}
      </Text>
      <Text size="body-small" color="secondary" noMargin>
        {preset.description}
      </Text>
    </ButtonBase>
  );
};

type Props = {|
  project: gdProject,
  layer: gdLayer,
  onClose: () => void,
  onShaderApplied: (appliedEffectsCount: number) => void,
|};

/**
 * Popup listing ready-made 3D and 2D shaders side by side. Picking one applies
 * it to the layer of the current scene.
 */
const ShadersDialog = ({ project, layer, onClose, onShaderApplied }: Props) => {
  const classes = useStyles();
  const { isMobile } = useResponsiveWindowSize();

  const availableEffectTypes = React.useMemo(
    () =>
      new Set(
        enumerateEffectsMetadata(project).map(
          enumeratedEffectMetadata => enumeratedEffectMetadata.type
        )
      ),
    [project]
  );

  const is3DLayer = layer.getRenderingType() === '3d';
  const layerName = layer.getName();
  const [halfResolution, setHalfResolution] = React.useState<boolean>(() =>
    layerShadersUseHalfResolution(layer)
  );
  const [
    lastAppliedPreset,
    setLastAppliedPreset,
  ] = React.useState<?ShaderPreset>(null);

  const isPresetAvailable = React.useCallback(
    (preset: ShaderPreset) =>
      preset.effects.some(effectConfiguration =>
        availableEffectTypes.has(effectConfiguration.type)
      ),
    [availableEffectTypes]
  );

  const presets2D = React.useMemo(
    () => SHADER_PRESETS.filter(preset => preset.dimension === '2D'),
    []
  );
  const presets3D = React.useMemo(
    () => SHADER_PRESETS.filter(preset => preset.dimension === '3D'),
    []
  );

  const applyPreset = React.useCallback(
    (preset: ShaderPreset, useHalfResolution: boolean) => {
      const appliedEffectsCount = applyShaderPresetToLayer({
        layer,
        preset,
        availableEffectTypes,
        halfResolution: useHalfResolution,
      });
      onShaderApplied(appliedEffectsCount);
    },
    [availableEffectTypes, layer, onShaderApplied]
  );

  const onToggleHalfResolution = React.useCallback(
    (useHalfResolution: boolean) => {
      setHalfResolution(useHalfResolution);
      // Rename the shaders already on the layer, so the setting applies to
      // them too (and is saved with the project).
      let changedEffectsCount = setLayerShadersHalfResolution(
        layer,
        useHalfResolution
      );
      if (lastAppliedPreset) {
        applyPreset(lastAppliedPreset, useHalfResolution);
        changedEffectsCount++;
      }
      if (changedEffectsCount > 0) {
        onShaderApplied(changedEffectsCount);
      }
    },
    [applyPreset, lastAppliedPreset, layer, onShaderApplied]
  );

  const resetShader = React.useCallback(
    () => {
      const removedEffectsCount = removeShaderFromLayer(layer);
      onShaderApplied(removedEffectsCount > 0 ? 1 : 0);
      // Close so the scene is visible right away.
      onClose();
    },
    [layer, onClose, onShaderApplied]
  );

  const renderColumn = (
    title: React.Node,
    presets: Array<ShaderPreset>,
    disabledReason: ?React.Node
  ) => (
    <Column expand noMargin>
      <div className={classes.columnHeader}>
        <Text size="block-title" noMargin>
          {title}
        </Text>
        <Text size="body-small" color="secondary" noMargin>
          <Trans>{presets.length} shaders</Trans>
        </Text>
      </div>
      {disabledReason && (
        <div className={classes.note}>
          <Text size="body-small" color="secondary" noMargin>
            {disabledReason}
          </Text>
        </div>
      )}
      <div className={classes.grid}>
        {presets.map(preset => (
          <ShaderCard
            key={preset.id}
            preset={preset}
            disabled={!!disabledReason || !isPresetAvailable(preset)}
            onChoose={() => {
              setLastAppliedPreset(preset);
              applyPreset(preset, halfResolution);
              // Close so the shader can be seen immediately on the scene.
              onClose();
            }}
          />
        ))}
      </div>
    </Column>
  );

  return (
    <Dialog
      title={<Trans>Shaders</Trans>}
      subtitle={
        layerName ? (
          <Trans>
            Pick a look for the layer “{layerName}”. It is applied to the whole
            scene.
          </Trans>
        ) : (
          <Trans>
            Pick a look for the base layer. It is applied to the whole scene.
          </Trans>
        )
      }
      open
      onRequestClose={onClose}
      maxWidth="lg"
      flexBody
      exceptionallyStillAllowRenderingInstancesEditors
      actions={[
        <FlatButton
          key="reset"
          label={<Trans>Remove shader</Trans>}
          onClick={resetShader}
        />,
        <FlatButton
          key="close"
          label={<Trans>Close</Trans>}
          onClick={onClose}
        />,
      ]}
    >
      <ScrollView>
        <div className={classes.riseIn}>
          <div className={classes.halfResolutionRow}>
            <Checkbox
              checked={halfResolution}
              onCheck={(event, checked) => onToggleHalfResolution(!!checked)}
              label={
                <Trans>
                  Half resolution (faster, softer): render the shaders with 4
                  times fewer pixels
                </Trans>
              }
            />
          </div>
          <ResponsiveLineStackLayout
            noMargin
            noColumnMargin
            expand
            noResponsiveLandscape
          >
            {renderColumn(
              <Trans>3D shaders</Trans>,
              presets3D,
              is3DLayer ? null : isMobile ? (
                <Trans>
                  Set the layer to 3D in its properties to use these.
                </Trans>
              ) : (
                <Trans>
                  This layer is 2D: set it to 3D in the layer properties to use
                  these shaders.
                </Trans>
              )
            )}
            {renderColumn(<Trans>2D shaders</Trans>, presets2D, null)}
          </ResponsiveLineStackLayout>
        </div>
      </ScrollView>
    </Dialog>
  );
};

export default ShadersDialog;
