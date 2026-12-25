use super::*;
    use crate::model::{LayoutDividerInput, LayoutRect, LayoutRoleInput};

    fn assert_rects(actual: &[LayoutRect], expected: &[[f64; 4]]) {
        assert_eq!(actual.len(), expected.len());
        for (rect, [x, y, width, height]) in actual.iter().zip(expected) {
            assert_eq!(
                [rect.x, rect.y, rect.width, rect.height],
                [*x, *y, *width, *height]
            );
        }
    }

    #[test]
    fn resolves_visibility_role_bounds_and_divider_geometry() {
        let output = resolve(&WorkspaceLayoutInput {
            active: true,
            hidden: false,
            window_visible: true,
            content_bounds: LayoutBounds {
                x: 0,
                y: 40,
                width: 1000,
                height: 600,
            },
            gap: 4,
            roles: vec![
                LayoutRoleInput {
                    role_id: "a".to_owned(),
                    rect: LayoutRect {
                        x: 0.0,
                        y: 0.0,
                        width: 0.5,
                        height: 1.0,
                    },
                },
                LayoutRoleInput {
                    role_id: "b".to_owned(),
                    rect: LayoutRect {
                        x: 0.5,
                        y: 0.0,
                        width: 0.5,
                        height: 1.0,
                    },
                },
            ],
            dividers: vec![LayoutDividerInput {
                axis: "vertical".to_owned(),
                before_role_ids: vec!["a".to_owned()],
                after_role_ids: vec!["b".to_owned()],
            }],
        });
        assert!(output.visible);
        let indicators = output.dividers[0].resize_indicators.as_ref().unwrap();
        assert_eq!(indicators.len(), 2);
        assert_eq!(indicators[0].label, "50% × 100%");
        assert_eq!(indicators[0].bounds, output.roles[0].bounds);
        assert_eq!(output.roles[0].bounds.width, 498);
        assert_eq!(output.roles[1].bounds.x, 502);
        assert_eq!(
            output.dividers[0].bounds,
            LayoutBounds {
                x: 498,
                y: 40,
                width: 4,
                height: 600
            }
        );
    }

    #[test]
    fn resolves_main_left_stack_right_gaps_on_both_axes_inside_the_observed_content_bounds() {
        let content_bounds = LayoutBounds {
            x: 17,
            y: 43,
            width: 1_000,
            height: 700,
        };
        for gap in [1, 2, 4, 6, 8, 12, 16] {
            let output = resolve(&WorkspaceLayoutInput {
                active: true,
                hidden: false,
                window_visible: true,
                content_bounds: content_bounds.clone(),
                gap,
                roles: vec![
                    LayoutRoleInput {
                        role_id: "main".to_owned(),
                        rect: LayoutRect {
                            x: 0.0,
                            y: 0.0,
                            width: 0.5,
                            height: 1.0,
                        },
                    },
                    LayoutRoleInput {
                        role_id: "top".to_owned(),
                        rect: LayoutRect {
                            x: 0.5,
                            y: 0.0,
                            width: 0.5,
                            height: 0.5,
                        },
                    },
                    LayoutRoleInput {
                        role_id: "bottom".to_owned(),
                        rect: LayoutRect {
                            x: 0.5,
                            y: 0.5,
                            width: 0.5,
                            height: 0.5,
                        },
                    },
                ],
                dividers: vec![
                    LayoutDividerInput {
                        axis: "vertical".to_owned(),
                        before_role_ids: vec!["main".to_owned()],
                        after_role_ids: vec!["top".to_owned(), "bottom".to_owned()],
                    },
                    LayoutDividerInput {
                        axis: "horizontal".to_owned(),
                        before_role_ids: vec!["top".to_owned()],
                        after_role_ids: vec!["bottom".to_owned()],
                    },
                ],
            });

            let main = &output.roles[0].bounds;
            let top = &output.roles[1].bounds;
            let bottom = &output.roles[2].bounds;
            assert_eq!(top.x - (main.x + main.width), gap as i32, "gap={gap}");
            assert_eq!(bottom.x - (main.x + main.width), gap as i32, "gap={gap}");
            assert_eq!(bottom.y - (top.y + top.height), gap as i32, "gap={gap}");
            assert_eq!(output.dividers[0].bounds.width, gap as i32, "gap={gap}");
            assert_eq!(output.dividers[1].bounds.height, gap as i32, "gap={gap}");
            let indicators = output.dividers[1].resize_indicators.as_ref().unwrap();
            assert_eq!(indicators.len(), 2, "only the linked right slots receive row resize indicators");
            assert!(indicators.iter().all(|item| item.bounds.x > output.roles[0].bounds.x));


            for bounds in output
                .roles
                .iter()
                .map(|role| &role.bounds)
                .chain(output.dividers.iter().map(|divider| &divider.bounds))
            {
                assert!(bounds.x >= content_bounds.x, "gap={gap}: {bounds:?}");
                assert!(bounds.y >= content_bounds.y, "gap={gap}: {bounds:?}");
                assert!(
                    bounds.x + bounds.width <= content_bounds.x + content_bounds.width,
                    "gap={gap}: {bounds:?}"
                );
                assert!(
                    bounds.y + bounds.height <= content_bounds.y + content_bounds.height,
                    "gap={gap}: {bounds:?}"
                );
            }
        }
    }

    #[test]
    fn resolves_adaptive_zoom_with_hysteresis() {
        {
            assert_eq!(adaptive_zoom_percent(1.0, None), 25);
        };
        {
            assert_eq!(adaptive_zoom_percent(371.0, None), 25);
        };
        {
            assert_eq!(adaptive_zoom_percent(372.0, None), 33);
        };
        {
            assert_eq!(adaptive_zoom_percent(531.0, None), 33);
        };
        {
            assert_eq!(adaptive_zoom_percent(532.0, None), 50);
        };
        {
            assert_eq!(adaptive_zoom_percent(748.0, None), 50);
        };
        {
            assert_eq!(adaptive_zoom_percent(749.0, None), 67);
        };
        {
            assert_eq!(adaptive_zoom_percent(908.0, None), 67);
        };
        {
            assert_eq!(adaptive_zoom_percent(909.0, None), 75);
        };
        {
            assert_eq!(adaptive_zoom_percent(991.0, None), 75);
        };
        {
            assert_eq!(adaptive_zoom_percent(992.0, None), 80);
        };
        {
            assert_eq!(adaptive_zoom_percent(1_087.0, None), 80);
        };
        {
            assert_eq!(adaptive_zoom_percent(1_088.0, None), 90);
        };
        {
            assert_eq!(adaptive_zoom_percent(1_215.0, None), 90);
        };
        {
            assert_eq!(adaptive_zoom_percent(1_216.0, None), 100);
        };
        {
            assert_eq!(adaptive_zoom_percent(1_278.0, None), 100);
        };
        {
            assert_eq!(adaptive_zoom_percent(1_343.0, None), 100);
        };
        {
            assert_eq!(adaptive_zoom_percent(1_344.0, None), 110);
        };
        {
            assert_eq!(adaptive_zoom_percent(1_503.0, None), 110);
        };
        {
            assert_eq!(adaptive_zoom_percent(1_504.0, None), 125);
        };
        {
            assert_eq!(adaptive_zoom_percent(2_560.0, None), 125);
        };
        {
            assert_eq!(adaptive_zoom_percent(372.0, Some(25)), 25);
            assert_eq!(adaptive_zoom_percent(383.0, Some(25)), 25);
            assert_eq!(adaptive_zoom_percent(384.0, Some(25)), 33);
            assert_eq!(adaptive_zoom_percent(371.0, Some(33)), 33);
            assert_eq!(adaptive_zoom_percent(360.0, Some(33)), 33);
            assert_eq!(adaptive_zoom_percent(359.0, Some(33)), 25);
        };
        {
            assert_eq!(adaptive_zoom_percent(f64::NAN, None), 100);
            assert_eq!(adaptive_zoom_percent(0.0, Some(67)), 67);
        };
    }

    #[test]
    fn normalizes_touching_and_persisted_rect_edges_to_one_authoritative_value() {
        let high_precision = normalize_rect_edges(&[
            LayoutRect {
                x: 0.0,
                y: 0.0,
                width: 0.333_333_333,
                height: 1.0,
            },
            LayoutRect {
                x: 0.333_333_334,
                y: 0.0,
                width: 0.666_666_666,
                height: 1.0,
            },
        ]);
        assert_eq!(high_precision[0].width, 0.3333);
        assert_eq!(high_precision[1].x, 0.3333);
        assert_eq!(high_precision[1].width, 0.6667);

        let persisted = vec![
            LayoutRect {
                x: 0.0,
                y: 0.0,
                width: 0.3333,
                height: 1.0,
            },
            LayoutRect {
                x: 0.3333,
                y: 0.0,
                width: 0.3333,
                height: 1.0,
            },
            LayoutRect {
                x: 0.6667,
                y: 0.0,
                width: 0.3333,
                height: 1.0,
            },
        ];
        let normalized = normalize_rect_edges(&persisted);
        {
            assert_rects(
                &normalized,
                &[
                    [0.0, 0.0, 0.3333, 1.0],
                    [0.3333, 0.0, 0.3334, 1.0],
                    [0.6667, 0.0, 0.3333, 1.0],
                ],
            );
            assert_eq!(persisted[1].width, 0.3333);
        };

        {
            let normalized = normalize_rect_edges(&[
                LayoutRect {
                    x: 0.0,
                    y: 0.0,
                    width: 0.5,
                    height: 0.4999,
                },
                LayoutRect {
                    x: 0.5,
                    y: 0.0,
                    width: 0.5,
                    height: 0.5,
                },
                LayoutRect {
                    x: 0.0,
                    y: 0.5,
                    width: 1.0,
                    height: 0.5,
                },
            ]);
            assert_rects(
                &normalized,
                &[
                    [0.0, 0.0, 0.5, 0.5],
                    [0.5, 0.0, 0.5, 0.5],
                    [0.0, 0.5, 1.0, 0.5],
                ],
            );
        };

        {
            let gapped = vec![
                LayoutRect {
                    x: 0.0,
                    y: 0.0,
                    width: 0.6665,
                    height: 1.0,
                },
                LayoutRect {
                    x: 0.6667,
                    y: 0.0,
                    width: 0.3333,
                    height: 1.0,
                },
            ];
            assert_rects(
                &normalize_rect_edges(&gapped),
                &[[0.0, 0.0, 0.6665, 1.0], [0.6667, 0.0, 0.3333, 1.0]],
            );
        };
    }

    #[test]
    fn rejects_divider_resize_with_out_of_range_geometry_instead_of_scanning_steps() {
        for width in [1_000.0, 1.0e300, f64::MAX] {
            let roles = vec![
                LayoutRoleInput {
                    role_id: "a".to_owned(),
                    rect: LayoutRect {
                        x: 0.0,
                        y: 0.0,
                        width: 0.5,
                        height: 1.0,
                    },
                },
                LayoutRoleInput {
                    role_id: "b".to_owned(),
                    rect: LayoutRect {
                        x: 0.5,
                        y: 0.0,
                        width,
                        height: 1.0,
                    },
                },
            ];
            let dividers = create_dividers(&roles);
            assert_eq!(dividers.len(), 1);
            assert!(
                resize_divider(&WorkspaceDividerResizeInput {
                    roles,
                    dividers,
                    divider_index: 0,
                    requested_position: 0.574,
                    previous_position: None,
                })
                .is_none()
            );
        }
    }

    #[test]
    fn creates_and_resizes_workspace_dividers() {
        let roles = vec![
            LayoutRoleInput {
                role_id: "a".to_owned(),
                rect: LayoutRect {
                    x: 0.0,
                    y: 0.0,
                    width: 0.5,
                    height: 1.0,
                },
            },
            LayoutRoleInput {
                role_id: "b".to_owned(),
                rect: LayoutRect {
                    x: 0.5,
                    y: 0.0,
                    width: 0.5,
                    height: 1.0,
                },
            },
        ];
        let dividers = create_dividers(&roles);
        assert_eq!(dividers.len(), 1);
        assert_eq!(dividers[0].before_role_ids, vec!["a"]);
        assert_eq!(dividers[0].after_role_ids, vec!["b"]);
        let output = resize_divider(&WorkspaceDividerResizeInput {
            roles,
            dividers,
            divider_index: 0,
            requested_position: 0.574,
            previous_position: None,
        })
        .expect("divider resize");
        assert!(output.changed);
        assert_eq!(output.position, 0.55);
        assert_eq!(output.roles[0].rect.width, 0.55);
        assert_eq!(output.roles[1].rect.x, 0.55);
        assert!((output.roles[1].rect.width - 0.45).abs() < DIVIDER_EPSILON);
    }

    fn rect([x, y, width, height]: [f64; 4]) -> LayoutRect {
        LayoutRect { x, y, width, height }
    }

    fn assert_near(actual: &[LayoutRect], expected: &[[f64; 4]]) {
        assert_eq!(actual.len(), expected.len());
        for (rect, expected) in actual.iter().zip(expected) {
            let actual = [rect.x, rect.y, rect.width, rect.height];
            assert!(
                actual.iter().zip(expected).all(|(left, right)| (left - right).abs() < 1e-9),
                "{actual:?} != {expected:?}"
            );
        }
    }

    #[test]
    fn an_enlarged_cell_shrinks_the_others_to_the_smallest_divider_size() {
        let halves = [rect([0.0, 0.0, 0.5, 1.0]), rect([0.5, 0.0, 0.5, 1.0])];
        assert_near(
            &enlarge_cell(&halves, 1).unwrap(),
            &[[0.0, 0.0, 0.12, 1.0], [0.12, 0.0, 0.88, 1.0]],
        );

        // One large cell beside a stack: the stacked cell grows on both axes.
        let main_and_stack = [
            rect([0.0, 0.0, 0.5, 1.0]),
            rect([0.5, 0.0, 0.5, 0.5]),
            rect([0.5, 0.5, 0.5, 0.5]),
        ];
        assert_near(
            &enlarge_cell(&main_and_stack, 2).unwrap(),
            &[
                [0.0, 0.0, 0.12, 1.0],
                [0.12, 0.0, 0.88, 0.12],
                [0.12, 0.12, 0.88, 0.88],
            ],
        );
        assert_near(
            &enlarge_cell(&main_and_stack, 0).unwrap(),
            &[
                [0.0, 0.0, 0.88, 1.0],
                [0.88, 0.0, 0.12, 0.5],
                [0.88, 0.5, 0.12, 0.5],
            ],
        );
    }

    #[test]
    fn an_enlarged_cell_keeps_every_grid_line_aligned() {
        let grid = (0..9)
            .map(|index| {
                let (column, row) = (f64::from(index % 3), f64::from(index / 3));
                rect([column / 3.0, row / 3.0, 1.0 / 3.0, 1.0 / 3.0])
            })
            .collect::<Vec<_>>();
        let enlarged = enlarge_cell(&grid, 4).unwrap();
        assert_near(&enlarged[4..5], &[[0.12, 0.12, 0.76, 0.76]]);
        assert_near(&enlarged[8..], &[[0.88, 0.88, 0.12, 0.12]]);
        let area = enlarged.iter().map(|cell| cell.width * cell.height).sum::<f64>();
        assert!((area - 1.0).abs() < 1e-9);
    }

    #[test]
    fn a_cell_that_already_fills_its_layout_is_not_enlarged() {
        assert!(enlarge_cell(&[rect([0.0, 0.0, 1.0, 1.0])], 0).is_none());
        assert!(enlarge_cell(&[rect([0.0, 0.0, 1.0, 1.0])], 1).is_none());
        let narrow = [rect([0.0, 0.0, 0.12, 1.0]), rect([0.12, 0.0, 0.88, 1.0])];
        assert!(enlarge_cell(&narrow, 1).is_none());
        assert!(
            enlarge_cell(&[rect([0.0, 0.0, f64::NAN, 1.0]), rect([0.5, 0.0, 0.5, 1.0])], 1)
                .is_none()
        );
    }
