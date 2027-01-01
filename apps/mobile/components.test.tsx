import { themes } from '@lifting-logbook/design-tokens';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import { Card } from './components/Card';
import { ChoiceSheet } from './components/ChoiceSheet';
import { ListRow } from './components/ListRow';
import { LoadState } from './components/LoadState';
import { SegmentedControl } from './components/SegmentedControl';
import { TextField } from './components/TextField';
import { ThemeProvider } from './theme';

const light = themes.navy;
const inTheme = (node: React.ReactElement) => render(<ThemeProvider>{node}</ThemeProvider>);
const style = (node: { props: { style: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;

describe('the shared components (#3128)', () => {
  it('Card draws a bordered panel on the surface color', () => {
    inTheme(
      <Card testID="card">
        <Text>Inside</Text>
      </Card>,
    );
    expect(style(screen.getByTestId('card'))).toMatchObject({ backgroundColor: light.colorSurface, borderWidth: 1 });
    expect(screen.getByText('Inside')).toBeTruthy();
  });

  it('TextField is named by its label, 48 dp tall, and announces its error', () => {
    const onChangeText = jest.fn();
    const { rerender } = inTheme(<TextField label="Waist (cm)" value="" onChangeText={onChangeText} />);
    const field = screen.getByLabelText('Waist (cm)');
    expect(style(field)).toMatchObject({ minHeight: 48, borderColor: light.colorBorderField });
    fireEvent.changeText(field, '81');
    expect(onChangeText).toHaveBeenCalledWith('81');
    expect(screen.queryByRole('alert')).toBeNull();
    rerender(
      <ThemeProvider>
        <TextField label="Waist (cm)" value="x" onChangeText={onChangeText} error="Enter a number." />
      </ThemeProvider>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a number.');
    expect(style(screen.getByLabelText('Waist (cm)')).borderColor).toBe(light.colorErrorText);
  });

  it('TextField takes a fuller name for a screen reader, in place of its label link', () => {
    inTheme(<TextField label="Sets" accessibilityLabel="Sets, Back Squat, Day 1, Week 2" value="3" onChangeText={jest.fn()} />);
    const field = screen.getByLabelText('Sets, Back Squat, Day 1, Week 2');
    // Android would read a labelled-by field by the label's text alone, so the link is left off.
    expect(field.props.accessibilityLabelledBy).toBeUndefined();
    expect(screen.getByText('Sets')).toBeTruthy();
  });

  it('SegmentedControl announces tabs with the chosen one selected, and changes on press', () => {
    function Range() {
      const [value, setValue] = useState<'4w' | '12w'>('4w');
      return (
        <SegmentedControl
          label="Chart range"
          options={[
            { value: '4w', label: '4 weeks' },
            { value: '12w', label: '12 weeks' },
          ]}
          value={value}
          onChange={setValue}
        />
      );
    }
    inTheme(<Range />);
    // The group isn't focusable itself (its tabs are), so it is found by its label.
    expect(screen.getByLabelText('Chart range').props.accessibilityRole).toBe('tablist');
    expect(screen.getByRole('tab', { name: '4 weeks', selected: true })).toBeTruthy();
    fireEvent.press(screen.getByRole('tab', { name: '12 weeks' }));
    expect(screen.getByRole('tab', { name: '12 weeks', selected: true })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '4 weeks', selected: false })).toBeTruthy();
  });

  it('SegmentedControl puts four or more segments two to a row, so a long word keeps whole (#3148)', () => {
    const options = (n: number) => ['A', 'B', 'C', 'D', 'E'].slice(0, n).map((v) => ({ value: v, label: v }));
    const { rerender } = inTheme(<SegmentedControl label="Views" options={options(4)} value="A" onChange={() => undefined} />);
    expect(style(screen.getByRole('tab', { name: 'D' })).width).toBe('50%');
    // Each second-row segment draws the line under the first row; the first column has no left line.
    expect(style(screen.getByRole('tab', { name: 'C' }))).toMatchObject({ borderTopWidth: 1, borderLeftWidth: 0 });
    rerender(
      <ThemeProvider>
        <SegmentedControl label="Views" options={options(3)} value="A" onChange={() => undefined} />
      </ThemeProvider>,
    );
    expect(style(screen.getByRole('tab', { name: 'C' }))).toMatchObject({ width: `${100 / 3}%`, borderTopWidth: 0, borderLeftWidth: 1 });
    // A fifth segment sits alone on the last row and grows to fill it.
    rerender(
      <ThemeProvider>
        <SegmentedControl label="Views" options={options(5)} value="A" onChange={() => undefined} />
      </ThemeProvider>,
    );
    expect(style(screen.getByRole('tab', { name: 'E' }))).toMatchObject({ width: '50%', flexGrow: 1, borderLeftWidth: 0, borderTopWidth: 1 });
  });

  it('ListRow is a button named by its label and detail', () => {
    const onPress = jest.fn();
    inTheme(<ListRow label="Settings" detail="Units and more" onPress={onPress} />);
    fireEvent.press(screen.getByRole('button', { name: 'Settings, Units and more' }));
    expect(onPress).toHaveBeenCalled();
  });

  it('LoadState shows a named spinner, or the error with a Retry', () => {
    const onRetry = jest.fn();
    const { rerender } = inTheme(<LoadState status="loading" loadingLabel="Loading your history" errorMessage="Couldn’t load." onRetry={onRetry} />);
    expect(screen.getByLabelText('Loading your history')).toBeTruthy();
    rerender(
      <ThemeProvider>
        <LoadState status="error" loadingLabel="Loading your history" errorMessage="Couldn’t load." onRetry={onRetry} />
      </ThemeProvider>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load.');
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalled();
  });
});

describe('ChoiceSheet (#3376)', () => {
  const options = [
    { value: 'a', label: 'Apple' },
    { value: 'b', label: 'Banana' },
  ];

  it('closes without a change when the option already chosen is chosen, as a web select does', () => {
    const onChange = jest.fn();
    inTheme(<ChoiceSheet label="Fruit" options={options} value="a" onChange={onChange} />);
    fireEvent.press(screen.getByRole('button', { name: 'Fruit: Apple' }));
    fireEvent.press(screen.getByRole('radio', { name: 'Apple' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('radio', { name: 'Banana' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Fruit: Apple' }));
    fireEvent.press(screen.getByRole('radio', { name: 'Banana' }));
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('shows the placeholder as the choice when no option is chosen', () => {
    inTheme(<ChoiceSheet label="Add" options={options} value="" placeholder="choose one" onChange={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Add: choose one' })).toBeTruthy();
  });
});
