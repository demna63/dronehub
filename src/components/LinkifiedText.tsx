import React from 'react';
import { linkifySegments } from '../utils/linkify';

interface LinkifiedTextProps {
  text: string;
}

/**
 * Plain user/agent text with every http(s) URL turned into a link that opens in a new tab.
 * Text is never parsed as HTML; `nofollow ugc` because post bodies are user content.
 */
const LinkifiedText: React.FC<LinkifiedTextProps> = ({ text }) => (
  <>
    {linkifySegments(text).map((seg, i) =>
      seg.kind === 'url' ? (
        <a
          key={i}
          href={seg.value}
          target="_blank"
          rel="noopener noreferrer nofollow ugc"
          className="break-all text-accent underline-offset-2 hover:underline"
          onClick={(e) => e.stopPropagation()}
        >
          {seg.value}
        </a>
      ) : (
        <React.Fragment key={i}>{seg.value}</React.Fragment>
      ),
    )}
  </>
);

export default LinkifiedText;
