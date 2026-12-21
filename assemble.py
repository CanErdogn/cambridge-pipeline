import re,sys
d='/home/user/dating/'
s=open(d+'v2.html').read()
src=open(d+'index.html').read() if 'const SPOTS=[' in open(d+'index.html').read() else open('/tmp/index.v2.html').read()
spots=re.search(r'const SPOTS=(\[.*?\n\]);',src,re.S).group(1)
aud=re.search(r'const AUD=(\[.*?\n\]);',src,re.S).group(1)
pid=sys.argv[1] if len(sys.argv)>1 else re.search(r'const PICKS="([^"]+)"',src).group(1)
out=s.replace('__BASEMAP__',open(d+'basemap.json').read()).replace('__SPOTS__',spots).replace('__AUD__',aud).replace('__PICKS__',pid)
open('/tmp/v2built.html','w').write(out)
open('/tmp/x.js','w').write(re.search(r'<script>\n(\{.*\})\n</script>',out,re.S).group(1))
t=open('/tmp/t.html').read()
fake=re.search(r'<body><script>.*?</script>',t,re.S).group(0)
open('/tmp/t3.html','w').write(out.replace('<body>',fake,1))
