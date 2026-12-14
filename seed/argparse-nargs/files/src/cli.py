import argparse


def build_parser():
    parser = argparse.ArgumentParser()
    parser.add_argument("--tags", nargs="+", default="untagged")
    return parser


def parse_tags(argv):
    args = build_parser().parse_args(argv)
    return args.tags
