/** Listing fields shared by the cursor feeds. Browse uses a different shape. */
const LISTING_FIELDS = `
      id name urlPath urlCover
      titleId: title_id
      translatedLanguage type contentRating genres
      score_val follows comments_total chaps_normal
      subName
      work: title_titleNode { data { format_ids } }`;

const EDITION_FIELDS = `
      id name subName translatedLanguage chaps_normal urlPath dbStatus isPublic`;

/**
 * Browse is keyed by the work, not by an edition. `comicNodes` is what turns
 * the work back into an edition id the rest of the source can open.
 */
const TITLE_FIELDS = `
    data {
      id
      name: title
      urlPath
      urlCover: cover_local_url
      remoteCoverUrl: cover_url
      originalLanguage: original_language
      type: type_id
      contentRating: content_rating_id
      genres: genre_ids
      originalStatus: status
      score_val: vote_val
      follows: total_follows
      comments_total: total_comments
      chaps_normal: total_chapters
      chapterPublishedAt: chap_last_public_at
    }
    comicNodes { data {${EDITION_FIELDS} } }`;

export const BROWSE_QUERY = `
query get_title_browse_items($select: Title_Browse_Select) {
  get_title_browse_items(select: $select) {${TITLE_FIELDS}
  }
}`;

export const LATEST_UPLOADS_QUERY = `
query get_title_latestUploads($select: Title_LatestUploads_Select) {
  get_title_latestUploads(select: $select) {
    before
    items {
      chapters(amount: 3) {
        data {
          id dbStatus dateCreate dateModify datePublic
          comicNode { data {${LISTING_FIELDS}
          } }
        }
      }
    }
  }
}`;

export const RECENTLY_ADDED_QUERY = `
query get_comic_recentlyAdded($select: Comic_RecentlyAdded_Select) {
  get_comic_recentlyAdded(select: $select) {
    before
    items { data {${LISTING_FIELDS}
    } }
  }
}`;

const TRACKING_FIELDS = `
      isMerged: is_merged
      mergedTo: merged_to
      trackingSites: tracking_sites {
        anilist myanimelist mangaupdates kitsu animeplanet shikimori mangabaka
      }`;

export const COMIC_QUERY = `
query get_comicNode($id: ID!) {
  get_comicNode(id: $id) {
    data {
      id name subName altNames
      titleId: title_id
      originalLanguage translatedLanguage
      originalStatus uploadStatus readDirection
      originalPubFrom { y }
      originalPubTill { y }
      type demographics contentRating genres
      authorNodes { data { name } }
      artistNodes { data { name } }
      publisherNodes { data { name } }
      tagNodes { data { name } }
      summary { html }
      extraInfo { text }
      chapterNode_up_to { data { dname } }
      urlPath urlCover
      score_val follows comments_total chaps_normal
      views { field count }
      work: title_titleNode {
        data { authors artists description format_ids${TRACKING_FIELDS} }
      }
    }
  }
}`;

export const TITLE_NODE_QUERY = `
query get_title_titleNode($id: ID!) {
  get_title_titleNode(id: $id) {
    data {${TRACKING_FIELDS} }
  }
}`;

export const EDITIONS_QUERY = `
query get_comicNode($id: ID!, $merge: Boolean!) {
  get_comicNode(id: $id) {
    data {
      id name subName translatedLanguage
      work: title_titleNode @include(if: $merge) {
        comicNodes { data {${EDITION_FIELDS} } }
      }
    }
  }
}`;

export const TITLE_COMICS_QUERY = `
query get_title_titleNode($id: ID!) {
  get_title_titleNode(id: $id) {
    comicNodes { data {${EDITION_FIELDS} } }
  }
}`;

const CHAPTER_FIELDS = `
    paging { next total }
    items {
      data {
        id dbStatus serial chaNum volNum dname title urlPath
        dateCreate dateModify datePublic
        srcName srcTitle
      }
    }`;

export const CHAPTERS_UNIQUE_QUERY = `
query get_comic_chapterList_uniqList($select: Select_Comic_ChapterList_UniqList) {
  get_comic_chapterList_uniqList(select: $select) {${CHAPTER_FIELDS}
  }
}`;

export const CHAPTERS_FULL_QUERY = `
query get_comic_chapterList_fullList($select: Select_Comic_ChapterList) {
  get_comic_chapterList_fullList(select: $select) {${CHAPTER_FIELDS}
  }
}`;

export const CHAPTER_PAGES_QUERY = `
query get_chapterNode($id: ID!) {
  get_chapterNode(id: $id) { data { imageUrls } }
}`;

export const CHAPTER_SOURCE_QUERY = `
query get_chapterNode($id: ID!) {
  get_chapterNode(id: $id) {
    data { comicNode { data { id } } }
  }
}`;
