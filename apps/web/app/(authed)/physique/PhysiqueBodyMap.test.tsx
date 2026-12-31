import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PHYSIQUE_NO_SIZE, PHYSIQUE_REGIONS, physiqueView } from '@lifting-logbook/view-models/physique';
import PhysiqueBodyMap from './PhysiqueBodyMap';
import { physiqueFixture } from './physiqueFixture';

function renderMap() {
  const view = physiqueView(physiqueFixture(), 'cm');
  const result = render(<PhysiqueBodyMap regions={view.regions} findings={view.findings} />);
  return { view, ...result };
}

const areaButtons = () => within(screen.getByRole('list', { name: 'Body map areas' })).getAllByRole('button');

describe('PhysiqueBodyMap (#2276)', () => {
  it('gives every area a button labelled in words, with its findings or none', () => {
    renderMap();
    expect(areaButtons()).toHaveLength(PHYSIQUE_REGIONS.length);
    expect(areaButtons().map((b) => b.textContent)).toContain('Forearm, left: 1 finding (Left and right)');
    expect(areaButtons().map((b) => b.textContent)).toContain('Forearm, right: no findings');
    expect(areaButtons().map((b) => b.textContent)).toContain('Neck: not measured yet');
  });

  it('is operated from the keyboard: Tab reaches an area, Enter lists its findings, each linking to the list', async () => {
    const user = userEvent.setup();
    renderMap();
    await user.tab();
    expect(areaButtons()[0]).toHaveFocus();
    // Neck, Shoulders, Chest, Back, Waist, Hips, then the left upper arm.
    await user.tab();
    await user.tab();
    await user.tab();
    await user.tab();
    await user.tab();
    await user.tab();
    const arm = screen.getByRole('button', { name: /^Upper arm, left/ });
    expect(arm).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(arm).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: 'Upper arm, left' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Upper arm, left: Left and right' })).toHaveAttribute(
      'href',
      '#finding-leftRight-upper_arm-left',
    );

    await user.keyboard(' ');
    expect(arm).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('heading', { name: 'Upper arm, left' })).not.toBeInTheDocument();
  });

  it('lists the chosen area’s size and date above its findings, its own side’s and never the mean (#2522)', async () => {
    const user = userEvent.setup();
    renderMap();
    await user.click(screen.getByRole('button', { name: /^Forearm, left: 1 finding/ }));
    const size = screen.getByText('Forearm, left: 27.0 cm on 2026-12-01');
    const finding = screen.getByRole('link', { name: 'Forearm, left: Left and right' });
    expect(size.compareDocumentPosition(finding) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The panel is the live region, so a screen reader hears the size too.
    expect(size.closest('[aria-live="polite"]')).not.toBeNull();
  });

  it('gives the size of an area without findings, and says when an area has none (#2522)', async () => {
    const user = userEvent.setup();
    renderMap();
    await user.click(screen.getByRole('button', { name: 'Forearm, right: no findings' }));
    expect(screen.getByText('Forearm, right: 30.5 cm on 2026-12-01')).toBeInTheDocument();
    expect(screen.getByText('No findings for this area.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Chest: not measured yet' }));
    expect(screen.getByText(PHYSIQUE_NO_SIZE)).toBeInTheDocument();
    // Never measured, so "no findings" would read as "it's fine".
    expect(screen.queryByText('No findings for this area.')).not.toBeInTheDocument();
  });

  it('hatches an area with a finding as well as tinting it, and outlines the chosen one, so not by color alone', async () => {
    const user = userEvent.setup();
    const { container } = renderMap();
    const front = container.querySelectorAll('figure')[0] as HTMLElement;
    const shape = (region: string) => front.querySelector(`[data-region="${region}"]`) as SVGGElement;
    // The hatch is a second shape over the area, filled with the pattern.
    expect(shape('forearm_left').querySelectorAll('rect')).toHaveLength(2);
    expect(shape('neck').querySelectorAll('rect')).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: /^Forearm, left/ }));
    expect(shape('forearm_left').querySelector('rect')?.getAttribute('class')).toContain('shapeSelected');
  });

  it('chooses an area tapped on a figure, the same as its button', () => {
    const { container } = renderMap();
    const back = container.querySelectorAll('figure')[1] as HTMLElement;
    fireEvent.click(back.querySelector('[data-region="calf_left"]') as Element);
    expect(screen.getByRole('button', { name: /^Calf, left/ })).toHaveAttribute('aria-pressed', 'true');
    // The figures repeat the buttons for a pointer, so assistive technology skips them.
    expect(back.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('lets go of an area tapped again on a figure, as its button does (#2276)', () => {
    const { container } = renderMap();
    const calf = container.querySelector('figure [data-region="calf_left"]');
    if (calf === null) throw new Error('the front figure has no left calf');
    fireEvent.click(calf);
    expect(screen.getByRole('button', { name: /^Calf, left/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(calf);
    expect(screen.getByRole('button', { name: /^Calf, left/ })).toHaveAttribute('aria-pressed', 'false');
  });

  it('defines the swatches’ hatching outside the figures, so hiding the figures keeps it (#2276)', () => {
    const { container } = renderMap();
    const swatchFill = screen
      .getByRole('button', { name: /^Forearm, left/ })
      .querySelector('rect[fill]')
      ?.getAttribute('fill');
    const id = swatchFill?.match(/^url\(#(.+)\)$/)?.[1];
    if (id === undefined) throw new Error('the swatch has no hatching');
    const pattern = container.querySelector(`pattern[id="${id}"]`);
    expect(pattern).not.toBeNull();
    expect(pattern?.closest('figure')).toBeNull();
  });

  it('puts the lifter’s right on the viewer’s left on the front figure, and the other way on the back', () => {
    const { container } = renderMap();
    const [front, back] = [...container.querySelectorAll('figure')];
    const x = (figure: Element | undefined, region: string) =>
      Number(figure?.querySelector(`[data-region="${region}"] rect`)?.getAttribute('x'));
    expect(x(front, 'upper_arm_right')).toBeLessThan(x(front, 'upper_arm_left'));
    expect(x(back, 'upper_arm_left')).toBeLessThan(x(back, 'upper_arm_right'));
  });
});
