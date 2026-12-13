// @flow
import * as React from 'react';
import { type CompactBehaviorPropertiesEditorProps } from './CompactBehaviorPropertiesEditorProps.flow';
import { CompactBehaviorPropertiesEditor } from './CompactBehaviorPropertiesEditor';
import useForceUpdate from '../../Utils/UseForceUpdate';

const CompactControllerMobileEditor = (props: CompactBehaviorPropertiesEditorProps): React.Node => {
  const {
    project,
    behaviors,
    object,
    layersContainer,
    behaviorMetadata,
    onOpenFullEditor,
    onBehaviorUpdated,
    resourceManagementProps,
  } = props;
  const forceUpdate = useForceUpdate();
  const _onBehaviorUpdated = React.useCallback(() => {
    forceUpdate();
    onBehaviorUpdated();
  }, [forceUpdate, onBehaviorUpdated]);

  return (
    <CompactBehaviorPropertiesEditor
      project={project}
      object={object}
      layersContainer={layersContainer}
      behaviors={behaviors}
      behaviorMetadata={behaviorMetadata}
      onOpenFullEditor={onOpenFullEditor}
      onBehaviorUpdated={_onBehaviorUpdated}
      resourceManagementProps={resourceManagementProps}
    />
  );
};

export default CompactControllerMobileEditor;
