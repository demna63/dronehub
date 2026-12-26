import React, { useState } from 'react';
import { postThumbUrl } from '../utils/postThumb';

interface PostThumbnailProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src' | 'onError'> {
  /** The post's original image URL. */
  src: string;
}

/**
 * A feed row's image: the 240×176 WebP thumbnail when one exists, else the original.
 *
 * Thumbnails are written by a Storage trigger after upload (functions/postThumbs.js),
 * so a brand-new post, or one uploaded before the backfill ran, has none yet. The
 * thumb then 404s once and the row swaps to the original, which is what every row
 * loaded before thumbnails existed. Width and height stay on the element, so the
 * swap cannot shift the layout.
 */
const PostThumbnail: React.FC<PostThumbnailProps> = ({ src, alt = '', ...imgProps }) => {
  const thumb = postThumbUrl(src);
  // Keyed on the original by the caller: a row reused for another post starts over.
  const [useOriginal, setUseOriginal] = useState(false);
  const current = thumb && !useOriginal ? thumb : src;

  return (
    <img
      {...imgProps}
      alt={alt}
      src={current}
      onError={current === thumb ? () => setUseOriginal(true) : undefined}
    />
  );
};

export default PostThumbnail;
