package main

import (
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// mmdbString, mmdbMap and mmdbUint encode MaxMind DB data fields (short sizes only).
func mmdbString(s string) []byte { return append([]byte{0x40 | byte(len(s))}, s...) }
func mmdbUint(typ byte, v uint32) []byte { // typ 5: uint16, 6: uint32
	if typ == 5 {
		return append([]byte{typ<<5 | 2}, byte(v>>8), byte(v))
	}
	return append([]byte{typ<<5 | 4}, binary.BigEndian.AppendUint32(nil, v)...)
}
func mmdbMap(kv ...[]byte) []byte {
	out := []byte{0xE0 | byte(len(kv)/2)}
	for _, b := range kv {
		out = append(out, b...)
	}
	return out
}
func mmdbArray(items ...[]byte) []byte {
	out := []byte{byte(len(items)), 4} // extended type 11 = 7 + 4
	for _, b := range items {
		out = append(out, b...)
	}
	return out
}

type mmdbEntry struct {
	ip   [4]byte
	bits int
	data []byte
}

func mmdbCity(cc, city, region string) []byte {
	names := func(n string) []byte { return mmdbMap(mmdbString("names"), mmdbMap(mmdbString("en"), mmdbString(n))) }
	kv := [][]byte{mmdbString("country"), mmdbMap(mmdbString("iso_code"), mmdbString(cc))}
	if city != "" {
		kv = append(kv, mmdbString("city"), names(city), mmdbString("subdivisions"), mmdbArray(names(region)))
	}
	return mmdbMap(kv...)
}

// testMMDB returns an IPv4 database in which 1.2.3.0/24 is Munich in Bavaria, Germany,
// 5.6.0.0/16 is France without a city, and everything else is not found.
func testMMDB(built time.Time) []byte {
	return mmdbBuild(built, []mmdbEntry{{[4]byte{1, 2, 3, 0}, 24, mmdbCity("DE", "München", "Bavaria")}, {[4]byte{5, 6, 0, 0}, 16, mmdbCity("FR", "", "")}})
}

// mmdbBuild writes a MaxMind DB (IPv4, record size 24) with the given prefixes.
func mmdbBuild(built time.Time, entries []mmdbEntry) []byte {
	var data []byte
	// Search tree: one chain of nodes per prefix; a node points to the next node on the prefix
	// bit and to "not found" (= node count) on the other.
	type node struct{ rec [2]int }
	var tree []node
	const notFound, leaf = -1, -2
	newNode := func() int { tree = append(tree, node{[2]int{notFound, notFound}}); return len(tree) - 1 }
	root := newNode()
	dataRef := map[int]int{} // node*2+side -> data offset
	for _, e := range entries {
		n := root
		for i := 0; i < e.bits; i++ {
			b := int(e.ip[i/8]>>(7-i%8)) & 1
			if i == e.bits-1 {
				dataRef[n*2+b], tree[n].rec[b] = len(data), leaf
				break
			}
			if tree[n].rec[b] < 0 {
				tree[n].rec[b] = newNode()
			}
			n = tree[n].rec[b]
		}
		data = append(data, e.data...)
	}
	count := len(tree)
	var out []byte
	for i, nd := range tree {
		for side, r := range nd.rec {
			v := r
			switch r {
			case notFound:
				v = count
			case leaf:
				v = count + 16 + dataRef[i*2+side]
			}
			out = append(out, byte(v>>16), byte(v>>8), byte(v))
		}
	}
	out = append(out, make([]byte, 16)...)
	out = append(out, data...)
	out = append(out, "\xAB\xCD\xEFMaxMind.com"...)
	out = append(out, mmdbMap(
		mmdbString("node_count"), mmdbUint(6, uint32(count)),
		mmdbString("record_size"), mmdbUint(5, 24),
		mmdbString("ip_version"), mmdbUint(5, 4),
		mmdbString("database_type"), mmdbString("DBIP-City-Lite"),
		mmdbString("binary_format_major_version"), mmdbUint(5, 2),
		mmdbString("binary_format_minor_version"), mmdbUint(5, 0),
		mmdbString("build_epoch"), append([]byte{8, 2}, binary.BigEndian.AppendUint64(nil, uint64(built.Unix()))...), // uint64 = 7 + 2
	)...)
	return out
}

func resetGeo(t *testing.T, path string, download bool) {
	t.Helper()
	if geo.r != nil {
		geo.r.Close()
	}
	geo.path, geo.download, geo.r, geo.mod, geo.tried, geo.cache, geo.warnedFor = path, download, nil, time.Time{}, time.Time{}, nil, ""
	t.Cleanup(func() {
		if geo.r != nil {
			geo.r.Close()
		}
		geo.path, geo.download, geo.r = "", false, nil
	})
}

func TestGeoLookup(t *testing.T) {
	path := filepath.Join(t.TempDir(), "city.mmdb")
	if err := os.WriteFile(path, testMMDB(time.Now()), 0o644); err != nil {
		t.Fatal(err)
	}
	resetGeo(t, path, false)
	geoRefresh(time.Now())
	if geo.r == nil {
		t.Fatal("database not opened")
	}
	for host, want := range map[string]geoInfo{
		"1.2.3.4":        {"de", "DE_M%C3%BCnchen_Bavaria"},
		"::ffff:1.2.3.9": {"de", "DE_M%C3%BCnchen_Bavaria"},
		"5.6.7.8":        {"fr", ""},
		"9.9.9.9":        {},
		"example.com":    {},
	} {
		if got := geoLookup(host); got != want {
			t.Errorf("geoLookup(%q) = %+v, want %+v", host, got, want)
		}
	}
}

// The updater counts countries and cities from the database and keeps them in the data file.
func TestGeoUpdate(t *testing.T) {
	dir := t.TempDir()
	db := filepath.Join(dir, "city.mmdb")
	if err := os.WriteFile(db, testMMDB(time.Now()), 0o644); err != nil {
		t.Fatal(err)
	}
	resetGeo(t, db, false)
	geoRefresh(time.Now())
	lines := `1.2.3.4 - - [01/Oct/2026:10:00:00 +0000] "GET / HTTP/1.1" 200 100 "-" "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"
5.6.7.8 - - [01/Oct/2026:10:00:01 +0000] "GET / HTTP/1.1" 200 100 "-" "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"
9.9.9.9 - - [01/Oct/2026:10:00:02 +0000] "GET / HTTP/1.1" 200 100 "-" "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"
`
	for i, text := range []string{lines, lines + strings.ReplaceAll(lines, "10:00:0", "11:00:0")} {
		if err := os.WriteFile(filepath.Join(dir, "edge.log"), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
		update(t, "edge", dir, dir) // the second run adds the new lines to the data file
		df, err := readDataFile(filepath.Join(dir, "awstats102026.edge.txt"))
		if err != nil {
			t.Fatal(err)
		}
		n := int64(i + 1)
		got := map[string]int64{}
		for _, r := range df.sections["DOMAIN"] {
			got[r[0]] = fi(r, 2)
		}
		if len(got) != 3 || got["de"] != n || got["fr"] != n || got["ip"] != n {
			t.Errorf("run %d: DOMAIN hits %v", n, got)
		}
		city := df.sections[geoCitySection]
		if len(city) != 1 || city[0][0] != "DE_M%C3%BCnchen_Bavaria" || fi(city[0], 1) != n || fi(city[0], 2) != n || fi(city[0], 3) != 100*n || fi(city[0], 4) != []int64{20261001100000, 20261001110000}[i] {
			t.Errorf("run %d: %s = %v", n, geoCitySection, city)
		}
	}
}

func TestGeoDownload(t *testing.T) {
	now := time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC)
	var gz bytes.Buffer
	zw := gzip.NewWriter(&gz)
	zw.Write(testMMDB(now))
	zw.Close()
	var hits []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits = append(hits, r.URL.Path)
		if r.URL.Path == "/dbip-city-lite-2026-12.mmdb.gz" {
			w.Write(gz.Bytes())
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()
	old := geoDownloadURL
	geoDownloadURL = srv.URL + "/dbip-city-lite-%s.mmdb.gz"
	defer func() { geoDownloadURL = old }()

	path := filepath.Join(t.TempDir(), "city.mmdb")
	resetGeo(t, path, true)
	geoRefresh(now)
	if geo.r == nil || geoLookup("1.2.3.4").country != "de" {
		t.Fatalf("not downloaded and opened (requests %v)", hits)
	}
	geoRefresh(now.Add(time.Hour)) // built this month: no new request
	if len(hits) != 1 {
		t.Errorf("requests %v, want one", hits)
	}
	// January file not published yet: one try a day, the December file stays.
	jan := time.Date(2027, 1, 1, 6, 0, 0, 0, time.UTC)
	geoRefresh(jan)
	geoRefresh(jan.Add(time.Hour))
	if len(hits) != 2 || hits[1] != "/dbip-city-lite-2027-01.mmdb.gz" || geo.r == nil {
		t.Errorf("requests %v", hits)
	}
}

// A new process (one run, no -every) with this month's file on disk downloads nothing.
func TestGeoDownloadKeepsCurrentFile(t *testing.T) {
	now := time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC)
	var hits int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		http.NotFound(w, r)
	}))
	defer srv.Close()
	old := geoDownloadURL
	geoDownloadURL = srv.URL + "/dbip-city-lite-%s.mmdb.gz"
	defer func() { geoDownloadURL = old }()

	path := filepath.Join(t.TempDir(), "city.mmdb")
	if err := os.WriteFile(path, testMMDB(now.AddDate(0, 0, -6)), 0o644); err != nil {
		t.Fatal(err)
	}
	resetGeo(t, path, true)
	geoRefresh(now)
	if hits != 0 || geo.r == nil {
		t.Errorf("%d requests, database opened: %v", hits, geo.r != nil)
	}
}

// -geoipbackfill gives an old data file countries and cities from its hosts and leaves the
// other sections as they were.
func TestGeoBackfill(t *testing.T) {
	dir := t.TempDir()
	resetGeo(t, "", false) // the old file is written without a database
	lines := `1.2.3.4 - - [01/Oct/2026:10:00:00 +0000] "GET / HTTP/1.1" 200 100 "-" "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"
1.2.3.4 - - [01/Oct/2026:10:00:01 +0000] "GET /a.css HTTP/1.1" 200 50 "-" "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"
5.6.7.8 - - [01/Oct/2026:10:00:01 +0000] "GET / HTTP/1.1" 200 100 "-" "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"
9.9.9.9 - - [01/Oct/2026:10:00:02 +0000] "GET / HTTP/1.1" 200 100 "-" "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"
`
	if err := os.WriteFile(filepath.Join(dir, "edge.log"), []byte(lines), 0o644); err != nil {
		t.Fatal(err)
	}
	update(t, "edge", dir, dir)
	file := filepath.Join(dir, "awstats102026.edge.txt")
	orig, _ := os.ReadFile(file)
	before := rowsOf(t, file, false)

	db := filepath.Join(dir, "city.mmdb")
	if err := os.WriteFile(db, testMMDB(time.Now()), 0o644); err != nil {
		t.Fatal(err)
	}
	resetGeo(t, db, false)
	geoRefresh(time.Now())
	t.Setenv("AWSTATS_DATA", dir)
	for run := 0; run < 2; run++ { // a second run gives the same file
		if err := geoBackfill("edge", "testdata/conf"); err != nil {
			t.Fatal(err)
		}
	}
	after := rowsOf(t, file, false)
	for sec := range merged(before, after) {
		if sec == "DOMAIN" || sec == geoCitySection {
			continue
		}
		if strings.Join(before[sec], "\n") != strings.Join(after[sec], "\n") {
			t.Errorf("section %s changed", sec)
		}
	}
	if got, want := strings.Join(after["DOMAIN"], "|"), "de 1 2 150|fr 1 1 100|ip 1 1 100"; got != want {
		t.Errorf("DOMAIN %q, want %q", got, want)
	}
	if got, want := strings.Join(after[geoCitySection], "|"), "DE_M%C3%BCnchen_Bavaria 1 2 150 20261001100000"; got != want {
		t.Errorf("%s %q, want %q", geoCitySection, got, want)
	}
	if bak, _ := os.ReadFile(file + ".bak"); !bytes.Equal(bak, orig) {
		t.Error(".bak is not the original file")
	}
	// Every MAP position points to its BEGIN_ line.
	b, _ := os.ReadFile(file)
	df, _ := readDataFile(file)
	for _, r := range df.sections["MAP"] {
		name, pos := strings.TrimPrefix(r[0], "POS_"), fi(r, 1)
		if !bytes.HasPrefix(b[pos:], []byte("BEGIN_"+name+" ")) {
			t.Errorf("POS_%s %d points to %q", name, pos, b[pos:min(len(b), int(pos)+20)])
		}
	}
	if od, _ := readDataFile(file + ".bak"); len(df.sections["MAP"]) != len(od.sections["MAP"])+1 {
		t.Errorf("MAP has %d entries, the original %d", len(df.sections["MAP"]), len(od.sections["MAP"]))
	}
}
