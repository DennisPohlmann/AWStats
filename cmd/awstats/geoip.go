package main

import (
	"compress/gzip"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/oschwald/maxminddb-golang/v2"
)

// Optional IP geolocation from an MMDB file in the GeoIP2 City layout, made for DB-IP's
// free "IP to City Lite" database (CC BY 4.0, https://db-ip.com). Without a file the updater
// takes the country from the top-level domain of the host name, as before.

// geoCitySection is the data file section of the cities, named and keyed like the geoip2_city
// plugin of awstats.pl: CC_City_Region - pages - hits - bandwidth - last access.
const geoCitySection = "PLUGIN_geoip2_city"

// geoDownloadURL is DB-IP's monthly file; %s is YYYY-MM.
var geoDownloadURL = "https://download.db-ip.com/free/dbip-city-lite-%s.mmdb.gz"

type geoInfo struct{ country, city string } // country: lower case ISO code; city: section key

var geo struct {
	path      string
	download  bool
	r         *maxminddb.Reader
	mod       time.Time // modification time of the opened file
	tried     time.Time // last download attempt
	cache     map[string]geoInfo
	warnedFor string
}

type geoRecord struct {
	Country struct {
		ISOCode string `maxminddb:"iso_code"`
	} `maxminddb:"country"`
	City struct {
		Names map[string]string `maxminddb:"names"`
	} `maxminddb:"city"`
	Subdivisions []struct {
		Names map[string]string `maxminddb:"names"`
	} `maxminddb:"subdivisions"`
}

// geoRefresh downloads a newer database if downloads are on, and (re)opens the file when it
// changed. It runs before each update round; errors are logged and the old database stays.
func geoRefresh(now time.Time) {
	if geo.path == "" {
		return
	}
	if geo.download {
		if err := geoDownload(now); err != nil {
			fmt.Fprintln(os.Stderr, "Warning: GeoIP download:", err)
		}
	}
	st, err := os.Stat(geo.path)
	if err != nil {
		if geo.warnedFor != geo.path {
			fmt.Fprintf(os.Stderr, "Warning: GeoIP database %s: %v; countries come from host names only.\n", geo.path, err)
			geo.warnedFor = geo.path
		}
		return
	}
	if geo.r != nil && st.ModTime().Equal(geo.mod) {
		return
	}
	r, err := maxminddb.Open(geo.path)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Warning: GeoIP database %s: %v\n", geo.path, err)
		return
	}
	if geo.r != nil {
		geo.r.Close()
	}
	geo.r, geo.mod, geo.cache, geo.warnedFor = r, st.ModTime(), map[string]geoInfo{}, ""
	fmt.Printf("GeoIP database %s (%s, built %s)\n", geo.path, r.Metadata.DatabaseType, r.Metadata.BuildTime().UTC().Format("2006-01-02"))
}

// geoDownload fetches this month's file when the file there was built in an earlier month.
// DB-IP publishes at the start of a month; until then (or after an error) it tries once a day.
// Without any file it falls back to last month's.
func geoDownload(now time.Time) error {
	now = now.UTC()
	month := now.Format("2006-01")
	if geoBuiltMonth() >= month {
		return nil
	}
	if now.Sub(geo.tried) < 24*time.Hour {
		return nil
	}
	geo.tried = now
	months := []string{month}
	if _, err := os.Stat(geo.path); err != nil {
		months = append(months, now.AddDate(0, 0, -now.Day()).Format("2006-01"))
	}
	var err error
	for _, m := range months {
		if err = geoFetch(fmt.Sprintf(geoDownloadURL, m)); err == nil {
			return nil
		}
	}
	return err
}

// geoBuiltMonth is the build month (YYYY-MM) of the database file, also before it is opened,
// so a run of its own (no -every) does not download the file again; "" without a usable file.
func geoBuiltMonth() string {
	r := geo.r
	if r == nil {
		var err error
		if r, err = maxminddb.Open(geo.path); err != nil {
			return ""
		}
		defer r.Close()
	}
	return r.Metadata.BuildTime().UTC().Format("2006-01")
}

func geoFetch(src string) error {
	resp, err := (&http.Client{Timeout: 15 * time.Minute}).Get(src)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%s: %s", src, resp.Status)
	}
	gz, err := gzip.NewReader(resp.Body)
	if err != nil {
		return fmt.Errorf("%s: %w", src, err)
	}
	tmp := geo.path + ".download"
	f, err := os.Create(tmp)
	if err != nil {
		return err
	}
	_, err = io.Copy(f, gz)
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		var r *maxminddb.Reader
		if r, err = maxminddb.Open(tmp); err == nil { // never replace a good file with a broken one
			r.Close()
		}
	}
	if err != nil {
		os.Remove(tmp)
		return fmt.Errorf("%s: %w", src, err)
	}
	// A new file under the old name: the open reader keeps its own mapping of the old one.
	if err := os.Rename(tmp, geo.path); err != nil {
		os.Remove(tmp)
		return err
	}
	fmt.Printf("GeoIP database downloaded from %s\n", src)
	return nil
}

// geoLookup returns the country and city key of an IP address; empty when unknown or without a database.
func geoLookup(host string) geoInfo {
	if geo.r == nil {
		return geoInfo{}
	}
	if g, ok := geo.cache[host]; ok {
		return g
	}
	var g geoInfo
	if ip, err := netip.ParseAddr(host); err == nil {
		var rec geoRecord
		if err := geo.r.Lookup(ip.Unmap()).Decode(&rec); err == nil && len(rec.Country.ISOCode) == 2 && rec.Country.ISOCode != "ZZ" {
			g.country = strings.ToLower(rec.Country.ISOCode)
			if city := rec.City.Names["en"]; city != "" {
				g.city = rec.Country.ISOCode + "_" + geoKeyPart(city)
				if len(rec.Subdivisions) > 0 && rec.Subdivisions[0].Names["en"] != "" {
					g.city += "_" + geoKeyPart(rec.Subdivisions[0].Names["en"])
				}
			}
		}
	}
	geo.cache[host] = g
	return g
}

// geoKeyPart encodes a name for a section key: no spaces (the field separator) and no "_"
// (the key separator); non-ASCII letters as UTF-8 percent escapes.
func geoKeyPart(s string) string {
	return url.PathEscape(strings.ReplaceAll(s, "_", " "))
}
