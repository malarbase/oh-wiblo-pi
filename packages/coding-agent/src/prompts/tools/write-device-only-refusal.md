Filesystem writes are not available in this session. This `write` is the xd:// device transport: call it with `path: "xd://<tool>"` and the device's JSON arguments in `content` (`read xd://` lists mounted devices), or write a `local://<name>` scratch file.
{% if canYield %}
To deliver results to the caller, return the content in `yield` instead.
{% else %}
{% if diskPath %}
A `local://<name>` file is a real file on disk at {{ diskPath }}; give that path to whoever needs to read or copy it.
{% endif %}
{% endif %}
