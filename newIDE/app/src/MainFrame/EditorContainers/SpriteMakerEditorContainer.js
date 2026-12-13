// @flow
import React from 'react';
import {
  type RenderEditorContainerProps,
  type RenderEditorContainerPropsWithRef,
} from './BaseEditor';
import SpriteMaker from '../../SpriteMaker';

/**
 * The 2D Sprite Maker is opened in its own tab: it never replaces the scene
 * being edited.
 */
export class SpriteMakerEditorContainer extends React.Component<RenderEditorContainerProps> {
  getProject(): ?gdProject {
    return this.props.project;
  }

  getLayout(): ?gdLayout {
    return null;
  }

  updateToolbar() {
    this.props.setToolbar(null);
  }

  forceUpdateEditor() {
    // Nothing to update.
  }

  onEventsBasedObjectChildrenEdited() {}

  onSceneObjectEdited() {}

  onSceneObjectsDeleted() {}

  onSceneEventsModifiedOutsideEditor() {}

  selectAllInsideEditor() {}

  notifyChangesToInGameEditor() {}

  switchInGameEditorIfNoHotReloadIsNeeded() {}

  onInstancesModifiedOutsideEditor() {}

  onObjectsModifiedOutsideEditor() {}

  onWillDeleteObject() {}

  onExtensionsModifiedOutsideEditor() {}

  onObjectGroupsModifiedOutsideEditor() {}

  render(): any {
    const { project, resourceManagementProps, unsavedChanges } = this.props;
    if (!project) return null;

    const extraEditorProps = this.props.extraEditorProps;

    return (
      <SpriteMaker
        project={project}
        resourceManagementProps={resourceManagementProps}
        initialImageDataUrl={
          extraEditorProps ? extraEditorProps.spriteMakerImageDataUrl : null
        }
        onProjectModified={() => {
          if (unsavedChanges) unsavedChanges.triggerUnsavedChanges();
        }}
      />
    );
  }
}

export const renderSpriteMakerEditorContainer = (
  props: RenderEditorContainerPropsWithRef
): React.Node => <SpriteMakerEditorContainer {...props} />;
