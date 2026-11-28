DROP TRIGGER IF EXISTS membership_add;
DROP TRIGGER IF EXISTS file_membership_add;
DROP TRIGGER IF EXISTS album_photo_add;
CREATE TABLE IF NOT EXISTS album_photos(album_id INTEGER REFERENCES albums ON DELETE CASCADE,photo_id INTEGER REFERENCES photos ON DELETE CASCADE,PRIMARY KEY(album_id,photo_id));
CREATE INDEX IF NOT EXISTS ap_photo ON album_photos(photo_id,album_id);
CREATE TABLE IF NOT EXISTS timeline_counts(scope INTEGER NOT NULL,day TEXT NOT NULL,kind TEXT NOT NULL,ext TEXT NOT NULL,favorite INTEGER NOT NULL,n INTEGER NOT NULL,PRIMARY KEY(scope,day,kind,ext,favorite));
CREATE TRIGGER IF NOT EXISTS membership_add AFTER INSERT ON album_sources BEGIN
 INSERT OR IGNORE INTO album_photos(album_id,photo_id) SELECT NEW.album_id,photo_id FROM source_photos WHERE source_id=NEW.source_id;
END;
CREATE TRIGGER IF NOT EXISTS membership_remove AFTER DELETE ON album_sources BEGIN
 DELETE FROM album_photos WHERE album_id=OLD.album_id AND NOT EXISTS(SELECT 1 FROM source_photos sp JOIN album_sources ax ON ax.source_id=sp.source_id WHERE ax.album_id=OLD.album_id AND sp.photo_id=album_photos.photo_id);
END;
CREATE TRIGGER IF NOT EXISTS file_membership_add AFTER INSERT ON source_photos BEGIN
 INSERT OR IGNORE INTO album_photos(album_id,photo_id) SELECT album_id,NEW.photo_id FROM album_sources WHERE source_id=NEW.source_id;
END;
CREATE TRIGGER IF NOT EXISTS file_membership_remove AFTER DELETE ON source_photos BEGIN
 DELETE FROM album_photos WHERE photo_id=OLD.photo_id AND NOT EXISTS(SELECT 1 FROM source_photos sp JOIN album_sources ax ON ax.source_id=sp.source_id WHERE ax.album_id=album_photos.album_id AND sp.photo_id=OLD.photo_id);
END;
CREATE TRIGGER IF NOT EXISTS album_photo_add AFTER INSERT ON album_photos BEGIN
 UPDATE album_photos SET taken=(SELECT taken FROM photos WHERE id=NEW.photo_id),name_sort=(SELECT name_sort FROM photos WHERE id=NEW.photo_id) WHERE album_id=NEW.album_id AND photo_id=NEW.photo_id;
 UPDATE photos SET album_count=album_count+1 WHERE id=NEW.photo_id;
 INSERT INTO timeline_counts SELECT NEW.album_id,substr(taken,1,10),kind,ext,favorite,1 FROM photos WHERE id=NEW.photo_id ON CONFLICT(scope,day,kind,ext,favorite) DO UPDATE SET n=n+1;
 INSERT INTO timeline_counts SELECT 0,substr(taken,1,10),kind,ext,favorite,1 FROM photos WHERE id=NEW.photo_id AND album_count=1 ON CONFLICT(scope,day,kind,ext,favorite) DO UPDATE SET n=n+1;
END;
CREATE TRIGGER IF NOT EXISTS album_photo_remove AFTER DELETE ON album_photos BEGIN
 UPDATE photos SET album_count=album_count-1 WHERE id=OLD.photo_id;
 UPDATE timeline_counts SET n=n-1 WHERE scope=OLD.album_id AND (day,kind,ext,favorite)=(SELECT substr(taken,1,10),kind,ext,favorite FROM photos WHERE id=OLD.photo_id);
 UPDATE timeline_counts SET n=n-1 WHERE scope=0 AND (day,kind,ext,favorite)=(SELECT substr(taken,1,10),kind,ext,favorite FROM photos WHERE id=OLD.photo_id AND album_count=0);
END;
CREATE TRIGGER IF NOT EXISTS photo_summary_change AFTER UPDATE OF taken,kind,ext,favorite ON photos
WHEN OLD.taken<>NEW.taken OR OLD.kind<>NEW.kind OR OLD.ext<>NEW.ext OR OLD.favorite<>NEW.favorite BEGIN
 UPDATE timeline_counts SET n=n-1 WHERE (scope=0 OR scope IN(SELECT album_id FROM album_photos WHERE photo_id=NEW.id)) AND day=substr(OLD.taken,1,10) AND kind=OLD.kind AND ext=OLD.ext AND favorite=OLD.favorite AND NEW.album_count>0;
 INSERT INTO timeline_counts SELECT scope,substr(NEW.taken,1,10),NEW.kind,NEW.ext,NEW.favorite,1 FROM (SELECT album_id scope FROM album_photos WHERE photo_id=NEW.id UNION ALL SELECT 0 WHERE NEW.album_count>0) WHERE 1 ON CONFLICT(scope,day,kind,ext,favorite) DO UPDATE SET n=n+1;
END;
CREATE INDEX IF NOT EXISTS photos_visible_time ON photos(taken DESC,id DESC) WHERE album_count>0;
CREATE INDEX IF NOT EXISTS photos_visible_name ON photos(name_sort,id) WHERE album_count>0;
CREATE INDEX IF NOT EXISTS album_order_time ON album_photos(album_id,taken DESC,photo_id DESC);
CREATE INDEX IF NOT EXISTS album_order_name ON album_photos(album_id,name_sort,photo_id);
CREATE TRIGGER IF NOT EXISTS photo_order_change AFTER UPDATE OF taken,name_sort ON photos WHEN OLD.taken<>NEW.taken OR OLD.name_sort<>NEW.name_sort BEGIN
 UPDATE album_photos SET taken=NEW.taken,name_sort=NEW.name_sort WHERE photo_id=NEW.id;
END;
PRAGMA user_version=4;

CREATE INDEX IF NOT EXISTS photos_cache_state ON photos(cache_state,id) WHERE album_count>0;

CREATE INDEX IF NOT EXISTS caches_lru ON caches(accessed,photo_id);
CREATE TABLE IF NOT EXISTS cache_usage(id INTEGER PRIMARY KEY CHECK(id=1),bytes INTEGER NOT NULL);
INSERT OR IGNORE INTO cache_usage SELECT 1,coalesce(sum(bytes),0) FROM caches;
CREATE TRIGGER IF NOT EXISTS cache_insert AFTER INSERT ON caches BEGIN UPDATE cache_usage SET bytes=bytes+NEW.bytes WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cache_delete AFTER DELETE ON caches BEGIN UPDATE cache_usage SET bytes=bytes-OLD.bytes WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cache_update AFTER UPDATE OF bytes ON caches BEGIN UPDATE cache_usage SET bytes=bytes+NEW.bytes-OLD.bytes WHERE id=1; END;
