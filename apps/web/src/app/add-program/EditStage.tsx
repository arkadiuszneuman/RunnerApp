'use client';

import { useEffect, useState } from 'react';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Paper from '@mui/material/Paper';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { MultiplyStage, Stage, StageType, Timespan } from '@runner/core';
import dayjs from 'dayjs';
import { useAtom, useSetAtom } from 'jotai';
import _ from 'lodash';
import { programAtom } from '../atoms';
import ActionBar from '../base/ActionBar';
import CardTitle from '../base/CardTitle';
import Page from '../base/Page';
import SegmentedControl from '../base/SegmentedControl';
import { displayFont, enter, glass, stageTypeColor, stageTypeName, tokens } from '../theme';
import LiveTimePicker from './LiveTimePicker';
import { editingSectionAtom } from './atoms';

const STAGE_TYPES: StageType[] = ['simple', 'sprint', 'regeneration'];

function StageEdit(
  props: Readonly<{ stage: Stage; index: number; onStageChanged?: (stage: Stage) => void }>
) {
  const [stage, setStage] = useState(props.stage);

  useEffect(() => {
    if (!_.isEqual(props.stage, stage)) {
      props.onStageChanged?.(stage);
    }
  }, [props, stage]);

  const onBasedOnChanged = (value: 'bmp' | 'tempo') => {
    if (value === 'bmp') {
      setStage(
        (prev) =>
          ({
            ...prev,
            speedType: 'bmp',
            bmp: prev.speedType === 'bmp' ? prev.bmp : 142,
          }) satisfies Stage
      );
    } else {
      setStage((prev) => ({
        ...prev,
        speedType: 'tempo',
        tempo: prev.speedType === 'tempo' ? prev.tempo : Timespan.fromMinutes(5),
      }));
    }
  };

  const color = stageTypeColor[stage.type];

  return (
    <Paper
      variant="outlined"
      sx={{
        p: 2,
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        borderLeft: `3px solid ${color}`,
        transition: 'border-color 300ms ease',
        ...enter(props.index + 1),
      }}
    >
      <CardTitle sx={{ mb: 0 }}>Step {props.index + 1}</CardTitle>

      <SegmentedControl
        aria-label="Stage type"
        value={props.stage.type}
        onChange={(value) => setStage((prev) => ({ ...prev, type: value }))}
        options={STAGE_TYPES.map((type) => ({
          value: type,
          label: stageTypeName[type],
          color: stageTypeColor[type],
        }))}
      />

      <LiveTimePicker
        label="Segment time"
        ampm={false}
        maxTime={dayjs('1977-01-01T12:59:59')}
        views={['hours', 'minutes', 'seconds']}
        value={dayjs({
          hour: stage.duration.hours,
          minute: stage.duration.minutes,
          second: stage.duration.seconds,
        })}
        slotProps={{ textField: { fullWidth: true } }}
        onChange={(e) => {
          // Typing into the field reports partial/cleared input as null or an invalid date.
          if (!e?.isValid()) return;
          setStage(
            (prev) =>
              ({
                ...prev,
                duration: Timespan.fromHours(e.hour())
                  .add(Timespan.fromMinutes(e.minute()))
                  .add(Timespan.fromSeconds(e.second())),
              }) satisfies Stage
          );
        }}
      />

      <SegmentedControl
        aria-label="Based on"
        value={stage.speedType}
        onChange={onBasedOnChanged}
        options={[
          { value: 'bmp', label: 'Heart rate', color: tokens.heart },
          { value: 'tempo', label: 'Tempo', color: tokens.cyan },
        ]}
      />

      {stage.speedType === 'bmp' && (
        <TextField
          label="BPM"
          type="number"
          slotProps={{ htmlInput: { inputMode: 'numeric' } }}
          value={stage.speedType === 'bmp' ? stage.bmp : ''}
          onChange={(e) =>
            setStage(
              (prev) =>
                ({
                  duration: prev.duration,
                  type: prev.type,
                  bmp: Number(e.target.value),
                  speedType: 'bmp',
                }) satisfies Stage
            )
          }
        />
      )}

      {stage.speedType === 'tempo' && (
        <LiveTimePicker
          label="Tempo min/km"
          ampm={false}
          maxTime={dayjs('1977-01-01T00:15:00')}
          minTime={dayjs('1977-01-01T00:01:00')}
          views={['minutes', 'seconds']}
          value={dayjs({
            minute: stage.speedType === 'tempo' ? stage.tempo.minutes : 0,
            second: stage.speedType === 'tempo' ? stage.tempo.seconds : 0,
          })}
          slotProps={{ textField: { fullWidth: true } }}
          onChange={(e) => {
            if (!e?.isValid()) return;
            setStage((prev) => ({
              ...prev,
              tempo: Timespan.fromMinutes(e.minute()).add(Timespan.fromSeconds(e.second())),
            }));
          }}
        />
      )}
    </Paper>
  );
}

function MultiplyStageEdit() {
  const [editing, setEditing] = useAtom(editingSectionAtom);

  if (!editing) return null;
  const stage = editing.block;
  const setStage = (update: () => MultiplyStage) => setEditing({ ...editing, block: update() });

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <Paper
        variant="outlined"
        sx={{
          p: 2,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 2,
          ...enter(0),
        }}
      >
        <Box>
          <Typography sx={{ fontWeight: 600 }}>Repeat</Typography>
          <Typography variant="caption" color="text.secondary">
            How many times this block runs
          </Typography>
        </Box>
        <TextField
          type="number"
          size="small"
          value={stage.times}
          onChange={(e) => setStage(() => ({ ...stage, times: Number(e.target.value) }))}
          slotProps={{ htmlInput: { inputMode: 'numeric', 'aria-label': 'Repeat count' } }}
          sx={{
            width: 96,
            '& input': {
              fontFamily: displayFont,
              fontWeight: 700,
              fontSize: '1.2rem',
              textAlign: 'center',
            },
          }}
        />
      </Paper>

      {stage.stages.map((x, index) => (
        <StageEdit
          key={index}
          index={index}
          stage={x}
          onStageChanged={(edit) => {
            setStage(() => ({
              ...stage,
              times: stage.times,
              stages: stage.stages.map((s, i) => (i === index ? edit : s)),
            }));
          }}
        />
      ))}

      <Button
        variant="glass"
        startIcon={<AddRoundedIcon />}
        onClick={() =>
          setStage(() => ({
            ...stage,
            stages: [
              ...stage.stages,
              {
                type: 'simple',
                duration: Timespan.fromMinutes(1),
                speedType: 'bmp',
                bmp: 142,
              } satisfies Stage,
            ],
          }))
        }
      >
        Add step
      </Button>
    </Box>
  );
}

export default function EditStage() {
  const [editingStage, setEditingStage] = useAtom(editingSectionAtom);
  const setProgram = useSetAtom(programAtom);

  const handleSubmit = (e: React.FormEvent) => {
    if (editingStage) {
      e.preventDefault();
      const { index, block } = editingStage;
      const saved = { ...block, id: block.id ?? crypto.randomUUID() };
      setProgram((prev) =>
        index === null ? [...prev, saved] : prev.map((stage, i) => (i === index ? saved : stage))
      );
      setEditingStage(undefined);
    }
  };

  if (!editingStage) return null;
  const isExisting = editingStage.index !== null;

  return (
    <Page
      eyebrow="Program builder"
      title={isExisting ? 'Edit block' : 'New block'}
      back={() => setEditingStage(undefined)}
      backLabel="Back to the program"
    >
      <Box component="form" onSubmit={handleSubmit}>
        <MultiplyStageEdit />

        <ActionBar>
          {isExisting && (
            <IconButton
              aria-label="Delete block"
              onClick={() => {
                setProgram((prev) => prev.filter((_stage, i) => i !== editingStage.index));
                setEditingStage(undefined);
              }}
              sx={{ ...glass, color: tokens.heart, width: 56, height: 56, flexShrink: 0 }}
            >
              <DeleteOutlineRoundedIcon />
            </IconButton>
          )}
          <Button size="large" variant="glass" onClick={() => setEditingStage(undefined)}>
            Cancel
          </Button>
          <Button type="submit" size="large" variant="contained" sx={{ flex: 1 }}>
            {isExisting ? 'Update' : 'Add to program'}
          </Button>
        </ActionBar>
      </Box>
    </Page>
  );
}
