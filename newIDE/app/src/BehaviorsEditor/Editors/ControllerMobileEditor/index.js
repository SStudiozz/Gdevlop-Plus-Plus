// @flow
import { Trans } from '@lingui/macro';

import * as React from 'react';
import { type BehaviorEditorProps } from '../BehaviorEditorProps.flow';
import BehaviorPropertiesEditor from '../BehaviorPropertiesEditor';
import { Column, Line, Spacer } from '../../../UI/Grid';
import { ColumnStackLayout, LineStackLayout } from '../../../UI/Layout';
import Text from '../../../UI/Text';
import SemiControlledTextField from '../../../UI/SemiControlledTextField';
import Checkbox from '../../../UI/Checkbox';
import { Level2Separator } from '../../../CompactPropertiesEditor';
import useForceUpdate from '../../../Utils/UseForceUpdate';
import CameraTouchZonesEditor from './CameraTouchZonesEditor';

type Props = BehaviorEditorProps;

/**
 * Visual editor for the "Controller Mobile" behavior.
 *
 * The behavior drives a mobile controller for 3D games: a virtual joystick,
 * action buttons, camera touch zones and directional assignment. This editor
 * exposes those settings in a friendly way and delegates the raw behavior
 * properties to the generic property editor.
 */
const ControllerMobileEditor = (props: Props): React.Node => {
  const {
    project,
    behaviors,
    object,
    layersContainer,
    onBehaviorUpdated,
    resourceManagementProps,
    projectScopedContainersAccessor,
  } = props;

  const behavior = behaviors[0];
  const forceUpdate = useForceUpdate();

  const updateProperty = React.useCallback(
    (propertyName: string, value: string) => {
      behavior.updateProperty(propertyName, value);
      forceUpdate();
      onBehaviorUpdated();
    },
    [behavior, forceUpdate, onBehaviorUpdated]
  );

  const properties = behavior.getProperties();

  const get = (name: string): string => {
    try {
      return properties.has(name) ? properties.get(name).getValue() : '';
    } catch (e) {
      return '';
    }
  };

  return (
    <Column expand noOverflowParent>
      <ColumnStackLayout expand noMargin>
        <Text size="sub-title" noMargin>
          <Trans>Controller layout</Trans>
        </Text>
        <Line>
          <SemiControlledTextField
            fullWidth
            value={get('joystickSize')}
            floatingLabelText="Joystick size"
            type="number"
            onChange={newValue => updateProperty('joystickSize', newValue)}
          />
        </Line>
        <Line>
          <SemiControlledTextField
            fullWidth
            value={get('buttonSize')}
            floatingLabelText="Button size"
            type="number"
            onChange={newValue => updateProperty('buttonSize', newValue)}
          />
        </Line>
        <Line>
          <Checkbox
            label="Show on desktop"
            checked={get('showOnDesktop') === 'true'}
            onCheck={(e, checked) =>
              updateProperty('showOnDesktop', checked ? 'true' : 'false')
            }
          />
        </Line>
        <Spacer />
        <Level2Separator />
        <Text size="sub-title" noMargin>
          <Trans>Camera touch zones</Trans>
        </Text>
        <Line>
          <Checkbox
            label="Enable free-look zone"
            checked={get('enableFreeLookZone') !== 'false'}
            onCheck={(e, checked) =>
              updateProperty('enableFreeLookZone', checked ? 'true' : 'false')
            }
          />
        </Line>
        <Line>
          <SemiControlledTextField
            fullWidth
            value={get('lookSensitivity')}
            floatingLabelText="Look sensitivity"
            type="number"
            onChange={newValue => updateProperty('lookSensitivity', newValue)}
          />
        </Line>
        <Spacer />
        <Level2Separator />
        <Text size="sub-title" noMargin>
          <Trans>Buttons</Trans>
        </Text>
        <Line>
          <SemiControlledTextField
            fullWidth
            value={get('holdThreshold')}
            floatingLabelText="Hold threshold (seconds)"
            type="number"
            onChange={newValue => updateProperty('holdThreshold', newValue)}
          />
        </Line>
        <Line>
          <Checkbox
            label="Toggle buttons"
            checked={get('toggleButtons') === 'true'}
            onCheck={(e, checked) =>
              updateProperty('toggleButtons', checked ? 'true' : 'false')
            }
          />
        </Line>
        <Spacer />
        <Level2Separator />
        <Text size="sub-title" noMargin>
          <Trans>Camera touch zones</Trans>
        </Text>
        <CameraTouchZonesEditor
          value={get('cameraZones')}
          onChange={newValue => updateProperty('cameraZones', newValue)}
        />
      </ColumnStackLayout>
      <BehaviorPropertiesEditor
        project={project}
        object={object}
        behaviors={behaviors}
        layersContainer={layersContainer}
        onBehaviorUpdated={() => {
          forceUpdate();
          onBehaviorUpdated();
        }}
        resourceManagementProps={resourceManagementProps}
        projectScopedContainersAccessor={projectScopedContainersAccessor}
      />
    </Column>
  );
};

export default ControllerMobileEditor;
