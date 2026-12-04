import * as React from 'react';

import { FormControl, Option, Select } from '@mui/joy';

import { FormLabelStart } from './FormLabelStart';


const _AUTO = '_auto_'; // the Auto option's own value: never a stored one

const _styles = {
  control: {
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  select: {
    minWidth: '10rem',
  },
} as const;

const _slotProps = {
  button: { sx: { whiteSpace: 'inherit' } }, // a long label wraps
} as const;


export type FormSelectAutoOption<TValue extends string> = {
  value: TValue;
  label: string;
  description?: string; // the subtitle while this option is the pick
};


/**
 * A select whose first option is 'Auto', for a setting that stores nothing until the user picks. Unset is Auto, and
 * the subtitle then says what Auto resolves to today; with a pick, the subtitle is that option's description.
 *
 * Memoized: pass stable `options` and `onChange`.
 */
function FormSelectAutoControlInner<TValue extends string>(props: {
  title: string;
  description?: React.ReactNode; // in place of the subtitle, e.g. a warning
  tooltip?: React.ReactNode;
  disabled?: boolean;
  options: readonly FormSelectAutoOption<TValue>[];
  autoLabel: string | undefined; // what Auto resolves to today
  value: TValue | undefined; // the stored pick; unset = Auto
  onChange: (pick: TValue | undefined) => void;
}) {

  const { options, onChange } = props;

  const subtitle = props.description
    ?? (props.value === undefined ? props.autoLabel : options.find(option => option.value === props.value)?.description);

  // handlers

  const handleSelect = React.useCallback((_event: unknown, value: string | null) => {
    if (value !== null) onChange(value === _AUTO ? undefined : value as TValue);
  }, [onChange]);

  // memo components

  const optionElements = React.useMemo(() => options.map(option => (
    <Option key={option.value} value={option.value}>
      {option.label}
    </Option>
  )), [options]);

  return (
    <FormControl orientation='horizontal' disabled={props.disabled} sx={_styles.control}>
      <FormLabelStart title={props.title} description={subtitle} tooltip={props.tooltip} />
      <Select<string>
        disabled={props.disabled}
        value={props.value ?? _AUTO}
        onChange={handleSelect}
        slotProps={_slotProps}
        sx={_styles.select}
      >
        <Option value={_AUTO}>Auto</Option>
        {optionElements}
      </Select>
    </FormControl>
  );
}

export const FormSelectAutoControl = React.memo(FormSelectAutoControlInner) as typeof FormSelectAutoControlInner;
