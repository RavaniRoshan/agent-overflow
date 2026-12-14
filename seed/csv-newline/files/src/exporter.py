import csv
import io


def export_csv(rows):
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["id", "name"])
    for row in rows:
        writer.writerow(row)
    return output.getvalue()
