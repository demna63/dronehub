/**
 * Whether a post was written by the news agent, by author, `source` or `type`
 * (config `newsPosts` in reputation.json).
 *
 * Pure and dependency-free so both sides can use it: the reputation counters
 * (functions/reputation/core.js — a news post never moves anyone's stats) and
 * the post structured data (functions/postSeo.js — a news post is a
 * NewsArticle, not a forum posting), which the build-time prerender bundles.
 */
const CONFIG = require('./config/reputation.json');

const NEWS = CONFIG.newsPosts || {};

/**
 * @param {{ authorId?: string, source?: string, type?: string } | null | undefined} post
 * @returns {boolean}
 */
const isNewsPost = (post) => Boolean(post) && (
  (NEWS.authorUids || []).includes(post.authorId)
  || (NEWS.sources || []).includes(post.source)
  || (NEWS.types || []).includes(post.type)
);

module.exports = { isNewsPost };
