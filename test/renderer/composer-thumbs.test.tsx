import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ComposerThumbItems } from '../../src/renderer/ComposerImages';
import { t } from '../../src/shared/strings';
import { attachment } from '../helpers-images';

describe('ComposerThumbItems', () => {
  it('renders nothing for an empty list', () => {
    expect(renderToStaticMarkup(<ComposerThumbItems images={[]} onRemove={() => undefined} />)).toBe('');
  });
  it('shows one thumbnail per image, each with a labelled remove button', () => {
    const a = attachment('image/png');
    const html = renderToStaticMarkup(
      <ComposerThumbItems images={[{ key: 'i1', attachment: a }, { key: 'i2', attachment: attachment('image/jpeg') }]} onRemove={() => undefined} />,
    );
    expect(html.match(/<img /g)).toHaveLength(2);
    expect(html).toContain(`src="data:image/png;base64,${a.data}"`);
    expect(html.match(new RegExp(`aria-label="${t('composer.removeImage')}"`, 'g'))).toHaveLength(2);
  });
});

