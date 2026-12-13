// @flow
import * as React from 'react';
import GenericExpressionField from './GenericExpressionField';
import ResolutionHeightSlider from './ResolutionHeightSlider';
import {
  type ParameterFieldProps,
  type ParameterFieldInterface,
  type FieldFocusFunction,
} from './ParameterFieldCommons';

export default (React.forwardRef<ParameterFieldProps, ParameterFieldInterface>(
  function ExpressionField(props: ParameterFieldProps, ref) {
    const field = React.useRef<?GenericExpressionField>(null);
    const focus: FieldFocusFunction = options => {
      if (field.current) field.current.focus(options);
    };
    React.useImperativeHandle(ref, () => ({
      focus,
    }));

    const instructionType = props.instruction
      ? props.instruction.getType()
      : null;
    const shouldShowResolutionSlider =
      !props.isInline &&
      (instructionType === 'SetUnsavedResolution' ||
        instructionType === 'SetSavedResolution');

    return (
      <React.Fragment>
        <GenericExpressionField
          expressionType="number"
          ref={field}
          id={
            props.parameterIndex !== undefined
              ? `parameter-${props.parameterIndex}-expression-field`
              : undefined
          }
          {...props}
        />
        {shouldShowResolutionSlider && (
          <ResolutionHeightSlider
            value={props.value}
            onChange={props.onChange}
          />
        )}
      </React.Fragment>
    );
  }
): React.ComponentType<{
  ...ParameterFieldProps,
  +ref?: React.RefSetter<ParameterFieldInterface>,
}>);
