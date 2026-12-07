package main

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// geoBackfill recomputes the countries (DOMAIN) and cities (PLUGIN_geoip2_city) of every data
// file of a config from the hosts in its VISITOR section, with the open GeoIP database. All
// other sections stay byte for byte; the first run keeps the original as <file>.bak.
func geoBackfill(name, dir string) error {
	if geo.r == nil {
		return fmt.Errorf("-geoipbackfill needs a GeoIP database (-geoipdb)")
	}
	path, err := findConfig(name, dir)
	if err != nil {
		return err
	}
	c, err := loadConfig(path)
	if err != nil {
		return err
	}
	suffix := ""
	if name != "" {
		suffix = "." + name
	}
	re := regexp.MustCompile(`^awstats\d{6}` + regexp.QuoteMeta(suffix) + `\.txt$`)
	entries, err := os.ReadDir(c.DirData)
	if err != nil {
		return err
	}
	for _, e := range entries {
		if !re.MatchString(e.Name()) {
			continue
		}
		f := filepath.Join(c.DirData, e.Name())
		if err := backfillFile(f, c.MaxNbOf["Domain"]); err != nil {
			return fmt.Errorf("%s: %w", f, err)
		}
		fmt.Printf("Countries and cities recomputed in %s\n", f)
	}
	return nil
}

func backfillFile(path string, topDomains int) error {
	df, err := readDataFile(path)
	if err != nil {
		return err
	}
	if df.sections["VISITOR"] == nil {
		return fmt.Errorf("no VISITOR section")
	}
	h := newMonth("", "", nil)
	for _, r := range df.sections["VISITOR"] {
		host, p, hits, k := r[0], fi(r, 1), fi(r, 2), fi(r, 3)
		domain := "ip"
		g := geoLookup(strings.TrimPrefix(host, "::ffff:"))
		if g.country != "" {
			domain = g.country
		} else if !reIPv4.MatchString(host) && !reIPv6.MatchString(host) {
			if dm := reDomainTLD.FindStringSubmatch(host); dm != nil {
				domain = dm[1]
			}
		}
		addIf(h.domP, domain, p)
		addIf(h.domH, domain, hits)
		addIf(h.domK, domain, k)
		if g.city != "" {
			addIf(h.cityP, g.city, p)
			addIf(h.cityH, g.city, hits)
			addIf(h.cityK, g.city, k)
			h.cityL[g.city] = max(h.cityL[g.city], fi(r, 4))
		}
	}

	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	var dom, city bytes.Buffer
	fmt.Fprintf(&dom, "BEGIN_DOMAIN %d\n", len(h.domH))
	for _, k := range sortedKeys(h.domH, h.domP) {
		fmt.Fprintf(&dom, "%s %d %d %d\n", k, h.domP[k], h.domH[k], h.domK[k])
	}
	dom.WriteString("END_DOMAIN\n")
	if len(h.cityH) > 0 {
		fmt.Fprintf(&city, "BEGIN_%s %d\n", geoCitySection, len(h.cityH))
		for _, k := range sortedKeys(h.cityH, h.cityH) {
			l := ""
			if h.cityL[k] != 0 {
				l = fmt.Sprint(h.cityL[k])
			}
			fmt.Fprintf(&city, "%s %d %d %d %s\n", k, h.cityP[k], h.cityH[k], h.cityK[k], l)
		}
		fmt.Fprintf(&city, "END_%s\n", geoCitySection)
	}
	i := bytes.Index(b, []byte("\nEND_MAP\n"))
	if i < 0 {
		return fmt.Errorf("no MAP section")
	}
	head, body := b[:i+1], b[i+len("\nEND_MAP\n"):]
	if body, err = replaceSection(body, "DOMAIN", dom.Bytes(), nil); err != nil {
		return err
	}
	if body, err = replaceSection(body, geoCitySection, city.Bytes(), []byte("\n# Plugin key - Pages - Hits - Bandwidth - Last access\n")); err != nil {
		return err
	}

	// MAP: the same names, plus the cities; positions are where the BEGIN_ lines are now.
	var names []string
	start := bytes.Index(head, []byte("\nBEGIN_MAP"))
	if start < 0 {
		return fmt.Errorf("no MAP section")
	}
	for _, l := range strings.Split(string(head[start+1:]), "\n")[1:] {
		if n, ok := strings.CutPrefix(strings.Fields(l + " x")[0], "POS_"); ok && n != geoCitySection {
			names = append(names, n)
		}
	}
	if city.Len() > 0 {
		names = append(names, geoCitySection)
	}
	var m bytes.Buffer
	m.Write(head[:start+1])
	fmt.Fprintf(&m, "BEGIN_MAP %d\n", len(names)-2) // as saveMonth writes it
	mapLen := m.Len() + len("END_MAP\n")
	for _, n := range names {
		mapLen += len("POS_"+n+" ") + 20 + 1
	}
	for _, n := range names {
		pos := bytes.Index(body, []byte("\nBEGIN_"+n+" "))
		if pos < 0 {
			pos = bytes.Index(body, []byte("\nBEGIN_"+n+"\n"))
		}
		fmt.Fprintf(&m, "POS_%s %-20d\n", n, mapLen+pos+1)
	}
	m.WriteString("END_MAP\n")
	m.Write(body)

	if _, err := os.Stat(path + ".bak"); os.IsNotExist(err) {
		if err := os.WriteFile(path+".bak", b, 0o644); err != nil {
			return err
		}
	}
	tmp := path + ".tmp." + fmt.Sprint(os.Getpid())
	if err := os.WriteFile(tmp, m.Bytes(), 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		os.Remove(tmp)
		return err
	}
	return nil
}

// replaceSection puts text (BEGIN_ to END_ line) in place of the section name. A missing
// section is appended after DOMAIN with the comment ins; empty text removes the section.
func replaceSection(body []byte, name string, text, ins []byte) ([]byte, error) {
	begin := bytes.Index(body, []byte("\nBEGIN_"+name+" "))
	if begin < 0 {
		if len(text) == 0 {
			return body, nil
		}
		end := bytes.Index(body, []byte("\nEND_DOMAIN\n"))
		if end < 0 {
			return nil, fmt.Errorf("no DOMAIN section")
		}
		at := end + len("\nEND_DOMAIN\n")
		return append(append(append(append([]byte{}, body[:at]...), ins...), text...), body[at:]...), nil
	}
	end := bytes.Index(body[begin:], []byte("\nEND_"+name+"\n"))
	if end < 0 {
		return nil, fmt.Errorf("end of section %s not found", name)
	}
	end += begin + len("\nEND_"+name+"\n")
	return append(append(append([]byte{}, body[:begin+1]...), text...), body[end:]...), nil
}
