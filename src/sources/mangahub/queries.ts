/**
 * GraphQL documents used by the runner. The site's own client hits
 * `POST /graphql` with `x: m01`, which selects the MangaHub catalogue.
 */

const ITEM_FIELDS =
  "id,rank,title,slug,status,image,latestChapter,genres,author,isSafe,isLicensed,createdDate,updatedDate";

const MANGA_FIELDS = `${ITEM_FIELDS},mainSlug,alternativeTitle,artist,description,` +
  "isWebtoon,isYaoi,isPorn,isSoftPorn," +
  "chapters{number,title,date}";

const CHAPTER_FIELDS =
  "id,mangaID,number,title,slug,date,pages,s," +
  "manga{title,slug,mainSlug,description,isWebtoon,isYaoi,isPorn,isSoftPorn}";

export const SEARCH_QUERY =
  `query($q:String,$mod:SearchMod,$genre:String,$status:Status,` +
  `$hideNSFW:Boolean,$hideYaoi:Boolean,$alt:Boolean,$limit:Int,$offset:Int){` +
  `search(x:m01,q:$q,mod:$mod,genre:$genre,status:$status,` +
  `hideNSFW:$hideNSFW,hideYaoi:$hideYaoi,alt:$alt,count:true,limit:$limit,offset:$offset){` +
  `rows{${ITEM_FIELDS}},count}}`;

export const LATEST_QUERY =
  `query($limit:Int,$offset:Int){` +
  `latest(x:m01,limit:$limit,offset:$offset){` +
  `id,title,slug,image,latestChapter,createdDate,updatedDate,` +
  `chapters{number,title}}}`;

export const LATEST_POPULAR_QUERY =
  `{latestPopular(x:m01){id,title,slug,image,latestChapter,` +
  `isLicensed,chapters{number,title}}}`;

export const MANGA_QUERY = `query($slug:String!){manga(x:m01,slug:$slug){${MANGA_FIELDS}}}`;

export const CHAPTER_QUERY =
  `query($slug:String!,$number:Float!){chapter(x:m01,slug:$slug,number:$number){${CHAPTER_FIELDS}}}`;

export const GENRES_QUERY = "{genres{id,slug,title,count,group}}";
